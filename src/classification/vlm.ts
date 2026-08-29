import { File } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import OpenAI from "openai";
import {
  buildClusters,
  extractShapeResemblance,
  parseJsonObject,
} from "./parse";
import { buildSystemPrompt, formatWeatherContext } from "./prompts";
import type {
  Classifier,
  ClassifierInput,
  SceneAnalysis,
  VariantCluster,
} from "./types";

const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
const MAX_LONG_EDGE_PX = 1280;
const JPEG_QUALITY = 0.85;
// Headroom so the JSON object isn't cut off mid-cluster. Multi-cloud scenes with
// boxes + 3 guesses each are larger than the old single-prediction reply, so
// give the model room before finish_reason "length" truncates it.
const MAX_TOKENS = 6144;
const MAX_ATTEMPTS = 3;

/** Marks failures worth retrying (transient/truncated/unparseable), vs. hard errors. */
class RetriableError extends Error {}

type ImageBlock = { type: "image_url"; image_url: { url: string } };

export class VlmClassifier implements Classifier {
  readonly version: string;
  private readonly client: OpenAI;
  private readonly model: string;

  constructor(apiKey: string, model: string, baseURL: string = OPENROUTER_BASE_URL) {
    this.model = model;
    this.version = `vlm-${model}-0.3.0`;
    this.client = new OpenAI({
      apiKey,
      baseURL,
      dangerouslyAllowBrowser: true,
      // OpenRouter ranking/attribution headers (optional, ignored by other providers).
      defaultHeaders: {
        "HTTP-Referer": "https://github.com/sky-sight",
        "X-Title": "Sky Sight",
      },
    });
  }

  async classify(input: ClassifierInput): Promise<SceneAnalysis> {
    const start = Date.now();
    if (input.photoUris.length === 0) {
      throw new Error("classify() requires at least one photo.");
    }
    const base64Images = await Promise.all(
      input.photoUris.map(loadImageAsBase64)
    );
    const imageBlocks: ImageBlock[] = base64Images.map((b64) => ({
      type: "image_url",
      image_url: { url: `data:image/jpeg;base64,${b64}` },
    }));

    const baseInstruction =
      input.photoUris.length === 1
        ? "Detect every distinct cloud in this photo, box each one, and identify each as a JSON object conforming to the output format."
        : `These ${input.photoUris.length} photos are different angles/exposures of the SAME sky scene. Detect and box the clouds in each photo, cluster matching cloud types across the photos with shared letters, and identify each cluster. Return a JSON object conforming to the output format.`;
    const instruction = baseInstruction + formatWeatherContext(input.context);
    if (__DEV__ && input.context) {
      console.log("[classifier] weather priors:", input.context);
    }

    // Retry transient failures (network/5xx/429), truncated output, and
    // unparseable JSON. An empty-but-valid response (a sky with nothing
    // confidently identifiable) is a real answer and is NOT retried.
    let lastError: unknown;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const { clusters, shapeResemblance } = await this.requestScene(
          imageBlocks,
          instruction,
          input.photoUris.length
        );
        return {
          clusters,
          modelVersion: this.version,
          durationMs: Date.now() - start,
          shapeResemblance,
        };
      } catch (e) {
        lastError = e;
        if (!isRetriable(e) || attempt === MAX_ATTEMPTS) throw e;
        if (__DEV__) {
          console.warn(
            `[classifier] attempt ${attempt}/${MAX_ATTEMPTS} failed, retrying:`,
            e instanceof Error ? e.message : e
          );
        }
        await delay(400 * attempt);
      }
    }
    throw lastError; // unreachable: loop either returns or throws
  }

  /** One model call → validated clusters. Throws RetriableError on flaky output. */
  private async requestScene(
    imageBlocks: ImageBlock[],
    instruction: string,
    numImages: number
  ): Promise<{ clusters: VariantCluster[]; shapeResemblance: string }> {
    const response = await this.client.chat.completions.create({
      model: this.model,
      // Flash-Lite defaults to minimal thinking. Low offers a better balance for
      // visual cloud taxonomy without the cost and latency of deeper reasoning.
      reasoning: { effort: "low", exclude: true },
      max_tokens: MAX_TOKENS,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: buildSystemPrompt() },
        {
          role: "user",
          content: [...imageBlocks, { type: "text", text: instruction }],
        },
      ],
      // `reasoning` is an OpenRouter extension not represented in the OpenAI
      // SDK's current chat-completions TypeScript definitions.
    } as never);

    const choice = response.choices[0];
    const text = choice?.message?.content;
    const finish = choice?.finish_reason;
    if (!text) {
      throw new RetriableError(
        `Classifier returned no content (finish_reason: ${finish}).`
      );
    }

    let parsed;
    try {
      parsed = parseJsonObject(text);
    } catch {
      const why =
        finish === "length"
          ? "response truncated (finish_reason: length)"
          : "unparseable JSON";
      throw new RetriableError(
        `Classifier returned ${why}: ${text.slice(0, 200)}`
      );
    }

    const clusters = buildClusters(parsed, numImages);
    const shapeResemblance = extractShapeResemblance(parsed);
    return { clusters, shapeResemblance };
  }
}

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** True for failures a fresh attempt might fix: transient HTTP, network, or our RetriableError. */
function isRetriable(e: unknown): boolean {
  if (e instanceof RetriableError) return true;
  const status = (e as { status?: number })?.status;
  if (typeof status === "number") return status === 429 || status >= 500;
  // SDK network/timeout errors carry no HTTP status.
  const name = (e as { name?: string })?.name ?? "";
  return /Connection|Timeout|Fetch/i.test(name);
}

async function loadImageAsBase64(uri: string): Promise<string> {
  const context = ImageManipulator.manipulate(uri);
  context.resize({ width: MAX_LONG_EDGE_PX });
  const rendered = await context.renderAsync();
  const result = await rendered.saveAsync({
    format: SaveFormat.JPEG,
    compress: JPEG_QUALITY,
    base64: true,
  });
  if (result.base64) return result.base64;
  return await new File(result.uri).base64();
}
