/**
 * Box + genus agreement between vision LLMs. Each model is asked to box every distinct
 * cloud and label it with a WMO genus, using that model family's own documented box
 * convention:
 *   Gemini  {"box_2d": [ymin, xmin, ymax, xmax], "label": ...}, integers 0–1000 (Google's bounding-box docs)
 *   Qwen    {"bbox_2d": [x1, y1, x2, y2], "label": ...}, relative 0–1000 (Qwen-VL grounding convention)
 * Raw replies are cached; conversion and metrics are in ml/bbox_metrics.py, which first
 * checks each model's convention against calibration images with known boxes.
 *
 *   npx tsx bbox-agreement.ts --list ../data/label-eval/bbox/picks.json --models google/gemini-4-hydrogen,qwen/qwen4-35b-a3b
 */
import { existsSync, readFileSync } from "node:fs";
import { promises as fs } from "node:fs";
import { join, resolve } from "node:path";
import OpenAI from "openai";
import { taxonomy } from "../src/taxonomy";

// --root: folder the list's file paths are relative to; --out: where raw replies go.
const DIR = resolve(flag("--root") ?? join("..", "data", "label-eval"));
const OUT = resolve(flag("--out") ?? join("..", "data", "label-eval", "bbox", "raw"));

function flag(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
}
function apiKey(): string {
  const env = process.env.OPENROUTER_API_KEY ?? process.env.EXPO_PUBLIC_OPENROUTER_API_KEY;
  if (env) return env;
  const m = readFileSync(resolve("..", ".env"), "utf8").match(/^EXPO_PUBLIC_OPENROUTER_API_KEY\s*=\s*"?([^"\r\n]+)"?/m);
  if (!m) throw new Error("No OpenRouter key");
  return m[1].trim();
}

const GENERA = taxonomy.genera.map((g) => `- ${g.id}: ${g.description}`).join("\n");
const SPECIAL = taxonomy.special_clouds.map((s) => s.id).join(", ");

const TASK = `You are an expert in the WMO International Cloud Atlas. Find every distinct cloud in this sky photo and identify its genus.

Draw one box around each distinct cloud mass or cloud layer. Separate clouds of different genera get separate boxes. Several separate clouds of the same genus may each get their own box. A layer that covers much of the sky gets one box around the area it covers. Do not box the ground, buildings, trees or clear sky. If there are no clouds, return an empty list.

Label each box with exactly one genus ID from this list:
${GENERA}
Special clouds (use these IDs as the label too): ${SPECIAL}. Aircraft contrails are "homogenitus".`;

const FORMAT: Record<string, string> = {
  gemini: `Return JSON only: {"clouds": [{"box_2d": [ymin, xmin, ymax, xmax], "label": "<genus id>"}]}
Box coordinates are integers normalized to 0-1000 relative to the image, in the order [ymin, xmin, ymax, xmax].`,
  qwen: `Return JSON only: {"clouds": [{"bbox_2d": [x1, y1, x2, y2], "label": "<genus id>"}]}
bbox_2d is the box's top-left (x1, y1) and bottom-right (x2, y2) corners as relative coordinates on a 0-1000 scale.`,
};
const family = (model: string) => (model.includes("gemini") ? "gemini" : model.includes("qwen") ? "qwen" : "qwen");
export const promptFor = (model: string) => `${TASK}\n\n${FORMAT[family(model)]}`;

interface Item { id: string; file: string }
interface Rec { id: string; ok: boolean; text?: string; error?: string; cost?: number }
const rawPath = (model: string) => join(OUT, model.replace(/[/:]/g, "_") + ".jsonl");

async function classify(client: OpenAI, model: string, it: Item): Promise<Rec> {
  const b64 = (await fs.readFile(join(DIR, it.file))).toString("base64");
  let last = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = (await client.chat.completions.create({
        model,
        reasoning: { effort: "low", exclude: true },
        usage: { include: true },
        max_tokens: 8192,
        response_format: { type: "json_object" },
        messages: [{
          role: "user",
          content: [{ type: "image_url", image_url: { url: `data:image/jpeg;base64,${b64}` } }, { type: "text", text: promptFor(model) }],
        }],
      } as never, { timeout: 180_000 })) as OpenAI.Chat.Completions.ChatCompletion & { usage?: { cost?: number } };
      const text = res.choices?.[0]?.message?.content ?? "";
      if (!text) throw new Error(`empty (finish: ${res.choices?.[0]?.finish_reason})`);
      return { id: it.id, ok: true, text, cost: res.usage?.cost };
    } catch (e) {
      last = (e as Error).message.slice(0, 200);
    }
  }
  return { id: it.id, ok: false, error: last };
}

async function main(): Promise<void> {
  const items = JSON.parse(readFileSync(resolve(flag("--list")!), "utf8")) as Item[] | Record<string, { file: string }>;
  const list: Item[] = Array.isArray(items) ? items : Object.entries(items).map(([id, v]) => ({ id, file: v.file }));
  const models = (flag("--models") ?? "google/gemini-4-hydrogen,qwen/qwen4-35b-a3b").split(",");
  await fs.mkdir(OUT, { recursive: true });
  const client = new OpenAI({ apiKey: apiKey(), baseURL: "https://openrouter.ai/api/v1", maxRetries: 2, defaultHeaders: { "X-Title": "Sky Sight" } });
  await Promise.all(models.map(async (model) => {
    const done = new Set<string>();
    if (existsSync(rawPath(model))) {
      for (const l of readFileSync(rawPath(model), "utf8").split("\n")) if (l.trim()) { const r = JSON.parse(l) as Rec; if (r.ok) done.add(r.id); }
    }
    const todo = list.filter((it) => !done.has(it.id));
    let i = 0, cost = 0, fails = 0;
    await Promise.all(Array.from({ length: Number(flag("--concurrency") ?? 6) }, async () => {
      while (i < todo.length) {
        const r = await classify(client, model, todo[i++]);
        cost += r.cost ?? 0; if (!r.ok) fails++;
        await fs.appendFile(rawPath(model), JSON.stringify(r) + "\n");
      }
    }));
    console.log(`${model}: ${todo.length} classified, ${fails} failed, $${cost.toFixed(3)}`);
  }));
}
main().catch((e) => { console.error(e); process.exit(1); });
