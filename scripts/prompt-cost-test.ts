/**
 * Cost/quality test for a cheaper labelling prompt and cheaper Hydrogen tiers.
 *
 * Prompts:  full     the app's system prompt as shipped
 *           trimmed  one guess per cloud, ≤8-word reason, no shape_resemblance
 *           lite     trimmed + taxonomy without fields that don't help identification
 * Tiers:    sync     standard endpoint
 *           flex     Google AI Studio flex endpoint (half price, same sync API)
 *           batch    OpenRouter Batch API (half price, async; images must be accepted inline)
 *
 *   npx tsx prompt-cost-test.ts --tier sync --prompts full,trimmed,lite [--n 20]
 *   npx tsx prompt-cost-test.ts --tier batch --prompts trimmed --n 1      (probe)
 *   npx tsx prompt-cost-test.ts --report
 * Output: data/label-eval/prompt-cost/<tier>-<prompt>.jsonl, report.md
 */
import { existsSync, promises as fs, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import OpenAI from "openai";
import { buildClusters, parseJsonObject } from "../src/classification/parse";
import { buildSystemPrompt } from "../src/classification/prompts";
import { taxonomy } from "../src/taxonomy";

const MODEL = "google/gemini-4-hydrogen";
const DET = resolve("..", "data", "detector");
// --set <name>: a separate image set (spread over all 3,000 picks, any source) in its own folder.
const SET = process.argv.includes("--set") ? process.argv[process.argv.indexOf("--set") + 1] : "";
const OUT = resolve("..", "data", "label-eval", "prompt-cost", SET);
const INSTRUCTION = "Detect every distinct cloud in this photo, box each one, and identify each as a JSON object conforming to the output format.";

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

// ---------- prompts ----------

function swap(s: string, from: string, to: string): string {
  if (!s.includes(from)) throw new Error(`prompt text not found: ${from.slice(0, 60)}…`);
  return s.replace(from, to);
}
function trimmedInstructions(full: string): string {
  let s = full;
  s = swap(s, "For each lettered cluster, return the THREE highest-confidence taxonomic interpretations (fewer if you are not confident in three). ONLY include a guess if its confidence is at least 0.70 — do not pad the list with low-confidence filler.",
    "For each lettered cluster, return ONLY your single highest-confidence taxonomic interpretation, and only if its confidence is at least 0.70.");
  s = swap(s, "6. **Justify briefly.** The reasoning field describes the visual cues (shape, layer, opacity, texture, edge sharpness, sky position) that drove the call. One or two sentences.",
    "6. **Justify briefly.** The reasoning field names the key visual cues in at most 8 words.");
  const a = s.indexOf("9. **Shape resemblance");
  const b = s.indexOf("This must NOT influence the taxonomic IDs above.");
  if (a < 0 || b < 0) throw new Error("shape-resemblance rule not found");
  s = s.slice(0, a) + s.slice(b + "This must NOT influence the taxonomic IDs above.".length);
  s = swap(s, ',\n  "shape_resemblance": "<short phrase — always the closest resemblance>"', "");
  s = swap(s, '"<one or two sentences>"', '"<at most 8 words>"');
  s = swap(s, "Each cloud's \"guesses\" array holds up to 3 entries, ranked by confidence (highest first), every one ≥ 0.70.", "Each cloud's \"guesses\" array holds exactly 1 entry, with confidence ≥ 0.70.");
  s = swap(s, ' The "shape_resemblance" field is always a non-empty phrase.', "");
  return s;
}
const DROP = new Set(["etymology", "weather_significance", "rarity", "composition", "abbreviation", "rarity_tiers"]);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const lite = (o: any): any => Array.isArray(o) ? o.map(lite)
  : o && typeof o === "object" ? Object.fromEntries(Object.entries(o).filter(([k]) => !DROP.has(k)).map(([k, v]) => [k, lite(v)])) : o;

function systemPrompt(kind: string): string {
  const full = buildSystemPrompt();
  const tax = JSON.stringify(taxonomy);
  if (!full.endsWith(tax)) throw new Error("expected the taxonomy JSON at the end of the system prompt");
  const instructions = full.slice(0, full.length - tax.length);
  if (kind === "full" || kind === "full2") return full; // full2 = repeat run, to measure run-to-run noise
  if (kind === "trimmed") return trimmedInstructions(instructions) + tax;
  if (kind === "lite") return trimmedInstructions(instructions) + JSON.stringify(lite(taxonomy));
  throw new Error(`unknown prompt ${kind}`);
}

// ---------- requests ----------

interface Item { id: string; file: string; url?: string; accept?: string[] }

/** 20 test images spread across the 3,000 detector picks, limited to photos with a public source URL. */
function pickItems(n: number): Item[] {
  const all = JSON.parse(readFileSync(join(DET, "picks.json"), "utf8")) as Item[];
  if (SET) { const st = Math.floor(all.length / n); return all.filter((_, k) => k % st === 0).slice(0, n); }
  const urls = new Map<string, string>();
  const read = (f: string) => readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  for (const r of read(resolve("..", "data", "globe", "manifest.jsonl"))) urls.set(`globe-${r.id}`, r.url);
  for (const src of ["commons", "openverse"])
    for (const r of read(resolve("..", "data", src, "manifest.jsonl"))) if (r.sourceUrl) urls.set(`${src}-${String(r.sha1).slice(0, 16)}`, r.sourceUrl);
  const withUrl = all.filter((it) => urls.has(it.id)).map((it) => ({ ...it, url: urls.get(it.id) }));
  const step = Math.floor(withUrl.length / 20);
  return withUrl.filter((_, k) => k % step === 0).slice(0, n);
}
interface Rec { id: string; ok: boolean; text?: string; error?: string; cost?: number; usage?: unknown; provider?: string; ms?: number }
const rawPath = (tier: string, prompt: string) => join(OUT, `${tier}-${prompt}.jsonl`);

/** The Batch API only accepts public image URLs, so batch requests send the photo's original URL. */
async function body(prompt: string, it: Item, useUrl = false) {
  const url = useUrl ? it.url! : `data:image/jpeg;base64,${(await fs.readFile(join(DET, it.file))).toString("base64")}`;
  return {
    reasoning: { effort: "low", exclude: true },
    usage: { include: true },
    max_tokens: 6144,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: systemPrompt(prompt) },
      { role: "user", content: [{ type: "image_url", image_url: { url } }, { type: "text", text: INSTRUCTION }] },
    ],
  };
}

async function runSync(tier: string, prompt: string, items: Item[]) {
  const client = new OpenAI({ apiKey: apiKey(), baseURL: "https://openrouter.ai/api/v1", maxRetries: 2, defaultHeaders: { "X-Title": "Sky Sight" } });
  const provider = tier === "flex" ? { only: ["google-ai-studio/flex"], allow_fallbacks: false } : undefined;
  // Resume: skip images that already have a successful reply (later lines win in the report).
  const f = rawPath(tier, prompt);
  const done = new Set(existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Rec).filter((r) => r.ok).map((r) => r.id) : []);
  items = items.filter((it) => !done.has(it.id));
  console.log(`  ${tier}/${prompt}: ${done.size} already done, ${items.length} to run`);
  let i = 0;
  let n = 0;
  await Promise.all(Array.from({ length: Number(flag("--concurrency") ?? 5) }, async () => {
    while (i < items.length) {
      const it = items[i++];
      let rec: Rec = { id: it.id, ok: false };
      const t0 = Date.now();
      try {
        const res = (await client.chat.completions.create({ model: MODEL, ...(await body(prompt, it)), ...(provider ? { provider } : {}) } as never,
          { timeout: 300_000 })) as OpenAI.Chat.Completions.ChatCompletion & { usage?: { cost?: number }; provider?: string };
        // provider + ms confirm which endpoint served the request and how slow it was.
        rec = { id: it.id, ok: true, text: res.choices?.[0]?.message?.content ?? "", cost: res.usage?.cost, usage: res.usage, provider: res.provider, ms: Date.now() - t0 };
      } catch (e) { rec.error = (e as Error).message.slice(0, 300); }
      await fs.appendFile(rawPath(tier, prompt), JSON.stringify(rec) + "\n");
      if (++n % 250 === 0) console.log(`  ${n}/${items.length}`);
    }
  }));
}

async function api(path: string, init?: RequestInit) {
  const res = await fetch(`https://openrouter.ai/api/v1${path}`, { ...init, headers: { Authorization: `Bearer ${apiKey()}`, "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const text = await res.text();
  let json: unknown = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json: json as Record<string, any>, text };
}

async function runBatch(prompt: string, items: Item[]) {
  // Key order matters: endpoint/model/provider before requests (per OpenRouter's docs).
  const reqs = await Promise.all(items.map(async (it) => ({ custom_id: it.id, body: await body(prompt, it, true) })));
  const payload = { endpoint: "/v1/chat/completions", model: MODEL, completion_window: "24h", requests: reqs };
  const sub = await api("/batches", { method: "POST", body: JSON.stringify(payload) });
  console.log(`submit: HTTP ${sub.status}`, sub.text.slice(0, 400));
  if (sub.status !== 202) return;
  const id = sub.json.id as string;
  await fs.writeFile(join(OUT, `batch-${prompt}.meta.json`), JSON.stringify({ id, submitted: sub.json }, null, 1)); // recoverable if polling stops
  const t0 = Date.now();
  let st = sub.json;
  while (!["completed", "failed", "expired", "cancelled"].includes(st.status) && Date.now() - t0 < 8 * 3600_000) {
    await new Promise((r) => setTimeout(r, 60_000));
    st = (await api(`/batches/${id}`)).json;
    console.log(`  ${Math.round((Date.now() - t0) / 1000)}s ${st.status} ${JSON.stringify(st.request_counts)}`);
  }
  console.log("final:", JSON.stringify({ status: st.status, usage: st.usage, error: st.error, request_counts: st.request_counts }));
  await fs.writeFile(join(OUT, `batch-${prompt}.meta.json`), JSON.stringify({ id, final: st, seconds: (Date.now() - t0) / 1000 }, null, 1));
  if (st.status !== "completed") return;
  let cursor: string | undefined;
  do {
    const page = (await api(`/batches/${id}/results?limit=500${cursor ? `&cursor=${cursor}` : ""}`)).json;
    for (const row of page.data ?? []) {
      const b = row.response?.body;
      const rec: Rec = row.error ? { id: row.custom_id, ok: false, error: JSON.stringify(row.error) }
        : { id: row.custom_id, ok: true, text: b?.choices?.[0]?.message?.content ?? "", usage: b?.usage, cost: b?.usage?.cost };
      await fs.appendFile(rawPath("batch", prompt), JSON.stringify(rec) + "\n");
    }
    cursor = page.has_more ? page.next_cursor : undefined;
  } while (cursor);
  // Batch inputs/results are otherwise kept 30 days; these are public dataset photos, but tidy up anyway.
  const del = await api(`/batches/${id}`, { method: "DELETE" });
  console.log(`delete: HTTP ${del.status}`);
}

// ---------- report ----------

function summarize(text?: string) {
  try {
    const cs = buildClusters(parseJsonObject(text ?? ""), 1);
    const area = (c: (typeof cs)[number]) => c.detections.reduce((a, d) => a + d.box.w * d.box.h, 0);
    const primary = cs.length ? [...cs].sort((a, b) => area(b) - area(a))[0].guesses[0].observation : null;
    return { n: cs.length, primary: primary?.genus ?? null, species: primary?.species?.[0] ?? null,
      genera: new Set(cs.map((c) => c.guesses[0].observation.genus)), guesses: cs.reduce((a, c) => a + c.guesses.length, 0) };
  } catch { return null; }
}

function report(items: Item[]) {
  const files = existsSync(OUT) ? readFileSync(join(OUT, ".order"), "utf8").split("\n").filter(Boolean) : [];
  const load = (f: string) => new Map<string, Rec>(readFileSync(join(OUT, f), "utf8").split("\n").filter(Boolean).map((l) => { const r = JSON.parse(l) as Rec; return [r.id, r]; }));
  const refName = flag("--ref") ?? "sync-full";
  const ref = load(`${refName}.jsonl`);
  const out = [`| tier / prompt | ok | $ per image | → $ for 3,000 | reply chars | prompt tokens | guesses / cloud | same primary genus as ${refName} | same species | primary fits dataset label |`, "|---|---|---|---|---|---|---|---|---|---|"];
  for (const f of files) {
    if (!existsSync(join(OUT, f))) continue;
    const m = load(f);
    const ok = items.filter((it) => m.get(it.id)?.ok);
    const costs = ok.map((it) => m.get(it.id)!.cost).filter((c): c is number => typeof c === "number");
    const per = costs.length ? costs.reduce((a, b) => a + b, 0) / costs.length : NaN;
    const meta = f.startsWith("batch-") && existsSync(join(OUT, f.replace(".jsonl", ".meta.json"))) ? JSON.parse(readFileSync(join(OUT, f.replace(".jsonl", ".meta.json")), "utf8")) : null;
    const batchPer = meta?.final?.usage?.cost != null ? meta.final.usage.cost / ok.length : NaN;
    const p = Number.isNaN(per) ? batchPer : per;
    const chars = ok.reduce((a, it) => a + (m.get(it.id)!.text?.length ?? 0), 0) / Math.max(1, ok.length);
    const ptoks = ok.map((it) => (m.get(it.id)!.usage as { prompt_tokens?: number } | undefined)?.prompt_tokens).filter((x): x is number => !!x);
    const S = ok.map((it) => ({ it, s: summarize(m.get(it.id)!.text), r: summarize(ref.get(it.id)?.text) }));
    const valid = S.filter((x) => x.s && x.r);
    const g = valid.reduce((a, x) => a + x.s!.guesses, 0) / Math.max(1, valid.reduce((a, x) => a + x.s!.n, 0));
    const same = valid.filter((x) => x.s!.primary === x.r!.primary).length;
    const fits = valid.filter((x) => !!x.s!.primary && (x.it.accept ?? []).includes(x.s!.primary)).length;
    const sameSp = valid.filter((x) => x.s!.primary === x.r!.primary && x.s!.species === x.r!.species).length;
    out.push(`| ${f.replace(".jsonl", "")} | ${ok.length}/${items.length} | $${p.toFixed(4)} | $${(p * 3000).toFixed(0)} | ${Math.round(chars)} | ${ptoks.length ? Math.round(ptoks.reduce((a, b) => a + b, 0) / ptoks.length) : "—"} | ${g.toFixed(2)} | ${same}/${valid.length} | ${sameSp}/${valid.length} | ${fits}/${valid.length} |`);
  }
  const md = out.join("\n");
  return md;
}

async function main() {
  await fs.mkdir(OUT, { recursive: true });
  const items = pickItems(Number(flag("--n") ?? 20));
  for (const p of ["full", "trimmed", "lite"]) systemPrompt(p); // fail fast if a swap misses
  const orderFile = join(OUT, ".order");
  const order = existsSync(orderFile) ? readFileSync(orderFile, "utf8").split("\n").filter(Boolean) : [];
  if (process.argv.includes("--report")) {
    const md = report(pickItems(Number(flag("--n") ?? 20)));
    await fs.writeFile(join(OUT, "report.md"), md); console.log(md); return;
  }
  const tier = flag("--tier") ?? "sync";
  const prompts = (flag("--prompts") ?? "full").split(",");
  for (const prompt of prompts) {
    const f = `${tier}-${prompt}.jsonl`;
    if (!order.includes(f)) order.push(f);
  }
  await fs.writeFile(orderFile, order.join("\n"));
  for (const prompt of prompts) console.log(`${tier} / ${prompt}: ${items.length} images, system prompt ${systemPrompt(prompt).length} chars`);
  // Batches wait in a queue, so submit them all at once; sync tiers run one prompt after another.
  if (tier === "batch") await Promise.all(prompts.map((p) => runBatch(p, items)));
  else for (const p of prompts) await runSync(tier, p, items);
}
main().catch((e) => { console.error(e); process.exit(1); });
