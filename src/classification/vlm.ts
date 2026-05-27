import { File } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import OpenAI from "openai";
import { validateObservation } from "../taxonomy";
import type { Observation } from "../taxonomy/types";
import { buildSystemPrompt, formatWeatherContext } from "./prompts";
import type {
  Candidate,
  ClassificationResult,
  Classifier,
  ClassifierInput,
} from "./types";

const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
const MAX_LONG_EDGE_PX = 1280;
const JPEG_QUALITY = 0.85;
// Headroom so the JSON object isn't cut off mid-candidate (the old 2048 could
// truncate a 3-candidate reply, yielding unparseable output → finish_reason
// "length"). Surfaced in errors and used to decide retriability.
const MAX_TOKENS = 4096;
const MAX_ATTEMPTS = 3;
// shapeResemblance is a required field; if the model omits it despite the
// prompt, fall back to a neutral phrase rather than dropping the contract.
const SHAPE_RESEMBLANCE_FALLBACK = "a wisp still deciding what to become";

/** Marks failures worth retrying (transient/truncated/unparseable), vs. hard errors. */
class RetriableError extends Error {}

interface RawCandidate {
  genus: string;
  species: string[];
  varieties: string[];
  features: string[];
  accessories: string[];
  confidence: number;
  reasoning: string;
}

interface RawResponse {
  candidates?: RawCandidate[];
  shape_resemblance?: string | null;
}

export class VlmClassifier implements Classifier {
  readonly version: string;
  private readonly client: OpenAI;
  private readonly model: string;

  constructor(apiKey: string, model: string, baseURL: string = OPENROUTER_BASE_URL) {
    this.model = model;
    this.version = `vlm-${model}-0.2.0`;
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

  async classify(input: ClassifierInput): Promise<ClassificationResult> {
    const start = Date.now();
    if (input.photoUris.length === 0) {
      throw new Error("classify() requires at least one photo.");
    }
    const base64Images = await Promise.all(
      input.photoUris.map(loadImageAsBase64)
    );

    const imageBlocks = base64Images.map((b64) => ({
      type: "image_url" as const,
      image_url: { url: `data:image/jpeg;base64,${b64}` },
    }));

    const baseInstruction =
      input.photoUris.length === 1
        ? "Identify the clouds in this photo. Return up to 3 candidates ranked by confidence, as a JSON object conforming to the output format."
        : `These ${input.photoUris.length} photos are different angles/exposures of the SAME sky scene. Fuse them into a single assessment — do not classify them separately. Return up to 3 candidates ranked by confidence, as a JSON object conforming to the output format.`;
    const instruction = baseInstruction + formatWeatherContext(input.context);
    if (__DEV__ && input.context) {
      console.log("[classifier] weather priors:", input.context);
    }

    // Retry transient failures (network/5xx/429), truncated output, and
    // unparseable JSON — the model occasionally cuts a reply short. A genuine
    // taxonomy rejection (no valid candidates) is NOT retried; that's a real
    // answer about the photo, not a fluke.
    let lastError: unknown;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const { candidates, shapeResemblance } = await this.requestCandidates(
          imageBlocks,
          instruction
        );
        candidates.sort((a, b) => b.confidence - a.confidence);
        return {
          candidates,
          bestGuess: candidates[0],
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

  /** One model call → validated candidates. Throws RetriableError on flaky output. */
  private async requestCandidates(
    imageBlocks: { type: "image_url"; image_url: { url: string } }[],
    instruction: string
  ): Promise<{ candidates: Candidate[]; shapeResemblance: string }> {
    const response = await this.client.chat.completions.create({
      model: this.model,
      max_tokens: MAX_TOKENS,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: buildSystemPrompt() },
        {
          role: "user",
          content: [...imageBlocks, { type: "text", text: instruction }],
        },
      ],
    });

    const choice = response.choices[0];
    const text = choice?.message?.content;
    const finish = choice?.finish_reason;
    if (!text) {
      throw new RetriableError(
        `Classifier returned no content (finish_reason: ${finish}).`
      );
    }

    let parsed: RawResponse;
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

    const candidates: Candidate[] = [];
    for (const c of parsed.candidates ?? []) {
      const observation: Observation = {
        genus: c.genus,
        species: c.species ?? [],
        varieties: c.varieties ?? [],
        features: c.features ?? [],
        accessories: c.accessories ?? [],
      };
      const problems = validateObservation(observation);
      if (problems.length === 0) {
        candidates.push({
          observation,
          confidence: c.confidence,
          reasoning: c.reasoning,
        });
      } else if (__DEV__) {
        console.warn(
          "Dropping classifier candidate that failed taxonomy validation:",
          { observation, problems }
        );
      }
    }

    if (candidates.length === 0) {
      // Not retriable: the JSON parsed fine, the taxonomy just rejected it all.
      throw new Error(
        "Classifier returned no valid candidates — all combinations rejected by the WMO taxonomy."
      );
    }
    const raw = parsed.shape_resemblance;
    const shapeResemblance =
      typeof raw === "string" && raw.trim().length > 0
        ? raw.trim()
        : SHAPE_RESEMBLANCE_FALLBACK;
    return { candidates, shapeResemblance };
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

/**
 * Parse the model's JSON object, tolerating two common deviations: a ```json
 * fence wrapper, and trailing prose after the object. Throws if no complete
 * object is present (e.g. truncated mid-reply) — caller treats that as retriable.
 */
function parseJsonObject(text: string): RawResponse {
  const stripped = stripCodeFences(text);
  try {
    return JSON.parse(stripped);
  } catch {
    const first = stripped.indexOf("{");
    const last = stripped.lastIndexOf("}");
    if (first !== -1 && last > first) {
      return JSON.parse(stripped.slice(first, last + 1));
    }
    throw new Error("no complete JSON object found");
  }
}

/** Some models wrap JSON in ```json fences despite json_object mode; strip them. */
function stripCodeFences(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return fenced ? fenced[1] : trimmed;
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
