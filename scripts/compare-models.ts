/**
 * Model comparison: re-run every scene in a Sky Sight backup through other
 * OpenRouter vision models and score them against the predictions stored in
 * the backup (and against each other).
 *
 * READ-ONLY on the backup — the zip is never modified, nothing is restored.
 * Uses the app's real system prompt, parser, and WMO validation gate.
 *
 * The app stores one sighting per cloud variant, so sightings are regrouped
 * into scenes by hashing their photo bytes. Each scene is one API call per model.
 *
 * Raw responses are cached as JSONL in the output dir, so an interrupted run
 * resumes where it stopped and the report can be rebuilt for free.
 *
 * Usage (from scripts/):
 *   npx tsx compare-models.ts <backup.zip> --models a/b,c/d [--limit n] [--out dir]
 *   npx tsx compare-models.ts <backup.zip> --models ... --report-only
 *
 * The key is read from OPENROUTER_API_KEY, EXPO_PUBLIC_OPENROUTER_API_KEY, or ../.env.
 */
import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { existsSync, promises as fs, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import JSZip from "jszip";
import OpenAI from "openai";
import { buildClusters, parseJsonObject, type RawScene } from "../src/classification/parse";
import { buildSystemPrompt } from "../src/classification/prompts";
import { MIN_VARIANT_CONFIDENCE, type VariantCluster } from "../src/classification/types";

const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
const MAX_TOKENS = 6144;
const MAX_ATTEMPTS = 4;
const REQUEST_TIMEOUT_MS = 180_000;

// ---------- args ----------

interface Args {
  input: string;
  models: string[];
  limit: number | null;
  out: string;
  reportOnly: boolean;
  concurrency: number;
  exportDir: string | null;
  importAgent: { model: string; dir: string } | null;
}

function parseArgs(argv: string[]): Args {
  const pos: string[] = [];
  let models: string[] = [];
  let limit: number | null = null;
  let out = resolve("compare-out");
  let reportOnly = false;
  let concurrency = 4;
  let exportDir: string | null = null;
  let importAgent: { model: string; dir: string } | null = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--models") models = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--limit") limit = Number(argv[++i]);
    else if (a === "--out") out = resolve(argv[++i]);
    else if (a === "--report-only") reportOnly = true;
    else if (a === "--concurrency") concurrency = Number(argv[++i]);
    else if (a === "--export-scenes") exportDir = resolve(argv[++i]);
    else if (a === "--import-agent") importAgent = { model: argv[++i], dir: resolve(argv[++i]) };
    else pos.push(a);
  }
  if (!pos[0] || (models.length === 0 && !exportDir)) {
    throw new Error(
      "Usage: tsx compare-models.ts <backup.zip> --models a,b [--limit n] [--out dir] [--report-only]\n" +
        "       [--export-scenes dir] [--import-agent <model-name> <export-dir>]"
    );
  }
  // An imported agent is scored like any other model, but never called via OpenRouter.
  if (importAgent && !models.includes(importAgent.model)) models.push(importAgent.model);
  return { input: resolve(pos[0]), models, limit, out, reportOnly, concurrency, exportDir, importAgent };
}

function readApiKey(): string {
  const env = process.env.OPENROUTER_API_KEY ?? process.env.EXPO_PUBLIC_OPENROUTER_API_KEY;
  if (env) return env;
  const dotenv = resolve("..", ".env");
  if (existsSync(dotenv)) {
    const m = readFileSync(dotenv, "utf8").match(/^EXPO_PUBLIC_OPENROUTER_API_KEY\s*=\s*"?([^"\r\n]+)"?/m);
    if (m) return m[1].trim();
  }
  throw new Error("No OpenRouter key found (env or ../.env).");
}

// ---------- scenes from the backup ----------

interface Label {
  genus: string;
  species: string | null;
  varieties: string[];
  features: string[];
  confidence: number;
}

interface Scene {
  key: string; // hash of photo hashes
  photos: Buffer[];
  sightingIds: string[];
  baselineModels: string[];
  baseline: Label[]; // one per stored sighting (each = one variant)
  observedAt: number;
}

async function loadScenes(input: string): Promise<Scene[]> {
  const zip = await JSZip.loadAsync(await fs.readFile(input));
  const manifest = JSON.parse(await zip.file("manifest.json")!.async("string"));
  if (manifest.app !== "sky-sight") throw new Error("Not a Sky Sight backup.");
  const dbBytes = await zip.file("skysight.db")!.async("nodebuffer");
  // Work on a temp copy so the backup is never touched.
  const tmpDb = join(tmpdir(), `skysight-compare-${Date.now()}.db`);
  await fs.writeFile(tmpDb, dbBytes);
  const db = new Database(tmpDb, { readonly: true });

  const rows = db
    .prepare("SELECT id, genus, species, varieties, features, confidence, model_version, created_at, observed_at, photo_uri FROM sightings ORDER BY created_at ASC")
    .all() as {
    id: string; genus: string; species: string; varieties: string; features: string;
    confidence: number; model_version: string | null; created_at: number;
    observed_at: number | null; photo_uri: string | null;
  }[];
  const photosOf = db.prepare("SELECT uri FROM sighting_photos WHERE sighting_id = ? ORDER BY position").pluck();

  const scenes = new Map<string, Scene>();
  for (const r of rows) {
    let uris = photosOf.all(r.id) as string[];
    if (uris.length === 0 && r.photo_uri) uris = [r.photo_uri];
    const bufs: Buffer[] = [];
    for (const u of uris) {
      const f = zip.file("photos/" + basename(u));
      if (f) bufs.push(await f.async("nodebuffer"));
    }
    if (bufs.length === 0) continue;
    const key = createHash("sha1")
      .update(bufs.map((b) => createHash("sha1").update(b).digest("hex")).join("+"))
      .digest("hex")
      .slice(0, 12);
    let s = scenes.get(key);
    if (!s) {
      s = { key, photos: bufs, sightingIds: [], baselineModels: [], baseline: [], observedAt: r.observed_at ?? r.created_at };
      scenes.set(key, s);
    }
    s.sightingIds.push(r.id);
    const mv = (r.model_version ?? "unknown").replace(/^vlm-/, "").replace(/-0\.\d+\.\d+$/, "");
    if (!s.baselineModels.includes(mv)) s.baselineModels.push(mv);
    s.baseline.push({
      genus: r.genus,
      species: (JSON.parse(r.species) as string[])[0] ?? null,
      varieties: JSON.parse(r.varieties),
      features: JSON.parse(r.features),
      confidence: r.confidence,
    });
  }
  db.close();
  await fs.rm(tmpDb, { force: true });
  return [...scenes.values()];
}

// ---------- running models ----------

interface RunRecord {
  model: string;
  scene: string;
  ok: boolean;
  error?: string;
  text?: string;
  latencyMs: number;
  cost?: number;
  promptTokens?: number;
  completionTokens?: number;
  attempts: number;
}

const cacheFile = (out: string, model: string) => join(out, "raw", model.replace(/[/:]/g, "__") + ".jsonl");

async function loadCache(out: string, model: string): Promise<Map<string, RunRecord>> {
  const m = new Map<string, RunRecord>();
  const f = cacheFile(out, model);
  if (!existsSync(f)) return m;
  for (const line of (await fs.readFile(f, "utf8")).split("\n")) {
    if (!line.trim()) continue;
    const r = JSON.parse(line) as RunRecord;
    // Later lines win (a retry of an earlier failure overwrites it).
    m.set(r.scene, r);
  }
  return m;
}

async function callModel(client: OpenAI, model: string, scene: Scene): Promise<RunRecord> {
  const n = scene.photos.length;
  const instruction =
    n === 1
      ? "Detect every distinct cloud in this photo, box each one, and identify each as a JSON object conforming to the output format."
      : `These ${n} photos are different angles/exposures of the SAME sky scene. Detect and box the clouds in each photo, cluster matching cloud types across the photos with shared letters, and identify each cluster. Return a JSON object conforming to the output format.`;
  const content = [
    ...scene.photos.map((b) => ({ type: "image_url" as const, image_url: { url: `data:image/jpeg;base64,${b.toString("base64")}` } })),
    { type: "text" as const, text: instruction },
  ];
  const start = Date.now();
  let lastErr = "";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = (await client.chat.completions.create(
        {
          model,
          // Same settings as the app's VlmClassifier.
          reasoning: { effort: "low", exclude: true },
          usage: { include: true },
          max_tokens: MAX_TOKENS,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: buildSystemPrompt() },
            { role: "user", content },
          ],
        } as never,
        { timeout: REQUEST_TIMEOUT_MS }
      )) as OpenAI.Chat.Completions.ChatCompletion & { usage?: { cost?: number } };
      const text = res.choices?.[0]?.message?.content ?? "";
      if (!text) throw Object.assign(new Error(`empty content (finish: ${res.choices?.[0]?.finish_reason})`), { retriable: true });
      parseJsonObject(text); // throws → retry
      return {
        model, scene: scene.key, ok: true, text, latencyMs: Date.now() - start, attempts: attempt,
        cost: res.usage?.cost, promptTokens: res.usage?.prompt_tokens, completionTokens: res.usage?.completion_tokens,
      };
    } catch (e) {
      const status = (e as { status?: number }).status;
      lastErr = `${status ?? ""} ${(e as Error).message}`.trim().slice(0, 300);
      const retriable = status == null || status === 429 || status >= 500;
      if (!retriable || attempt === MAX_ATTEMPTS) break;
      await new Promise((r) => setTimeout(r, (status === 429 ? 5000 : 1000) * attempt));
    }
  }
  return { model, scene: scene.key, ok: false, error: lastErr, latencyMs: Date.now() - start, attempts: MAX_ATTEMPTS };
}

async function runModel(client: OpenAI, model: string, scenes: Scene[], out: string, concurrency: number): Promise<void> {
  const cache = await loadCache(out, model);
  const todo = scenes.filter((s) => !cache.get(s.key)?.ok);
  if (todo.length === 0) return;
  const file = cacheFile(out, model);
  let done = 0;
  let fails = 0;
  const conc = model.endsWith(":free") ? 1 : concurrency;
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const s = todo[next++];
      const rec = await callModel(client, model, s);
      await fs.appendFile(file, JSON.stringify(rec) + "\n");
      done++;
      if (!rec.ok) fails++;
      if (done % 10 === 0 || done === todo.length || !rec.ok) {
        console.log(`[${model}] ${done}/${todo.length}${fails ? ` (${fails} failed)` : ""}${rec.ok ? "" : ` — ${rec.error}`}`);
      }
    }
  };
  await Promise.all(Array.from({ length: conc }, worker));
}

// ---------- scoring ----------

interface Parsed {
  clusters: VariantCluster[];
  rawGuesses: number; // guesses ≥ floor before the WMO gate
  keptGuesses: number;
}

function analyze(text: string, numImages: number): Parsed {
  const raw = parseJsonObject(text) as RawScene;
  let rawGuesses = 0;
  for (const c of raw.clouds ?? []) for (const g of c.guesses ?? []) {
    if (typeof g.confidence === "number" && g.confidence >= MIN_VARIANT_CONFIDENCE) rawGuesses++;
  }
  const clusters = buildClusters(raw, numImages);
  const keptGuesses = clusters.reduce((a, c) => a + c.guesses.length, 0);
  return { clusters, rawGuesses, keptGuesses };
}

const topLabels = (p: Parsed): Label[] =>
  p.clusters.map((c) => {
    const o = c.guesses[0].observation;
    return { genus: o.genus, species: o.species[0] ?? null, varieties: o.varieties, features: o.features, confidence: c.guesses[0].confidence };
  });

const allGenera = (p: Parsed): Set<string> =>
  new Set(p.clusters.flatMap((c) => c.guesses.map((g) => g.observation.genus)));

const genusSet = (ls: Label[]) => new Set(ls.map((l) => l.genus));
const sk = (l: Label) => `${l.genus}${l.species ? " " + l.species : ""}`;

interface Agg { tp: number; fp: number; fn: number; exact: number; n: number; spMatch: number; spN: number; top3Hit: number; top3N: number }
const newAgg = (): Agg => ({ tp: 0, fp: 0, fn: 0, exact: 0, n: 0, spMatch: 0, spN: 0, top3Hit: 0, top3N: 0 });

function score(agg: Agg, ref: Label[], pred: Label[], predAllGenera?: Set<string>) {
  const r = genusSet(ref);
  const p = genusSet(pred);
  for (const g of p) (r.has(g) ? agg.tp++ : agg.fp++);
  for (const g of r) if (!p.has(g)) agg.fn++;
  agg.n++;
  if (r.size === p.size && [...r].every((g) => p.has(g))) agg.exact++;
  // Species: for each shared genus, does any ref species match any pred species?
  for (const g of r) {
    if (!p.has(g)) continue;
    const rs = new Set(ref.filter((l) => l.genus === g).map((l) => l.species ?? "-"));
    const ps = new Set(pred.filter((l) => l.genus === g).map((l) => l.species ?? "-"));
    agg.spN++;
    if ([...rs].some((s) => ps.has(s))) agg.spMatch++;
  }
  if (predAllGenera) for (const g of r) { agg.top3N++; if (predAllGenera.has(g)) agg.top3Hit++; }
}

const pct = (a: number, b: number) => (b === 0 ? "—" : `${Math.round((100 * a) / b)}%`);
const f1 = (a: Agg) => (2 * a.tp + a.fp + a.fn === 0 ? "—" : (2 * a.tp / (2 * a.tp + a.fp + a.fn)).toFixed(2));
const median = (xs: number[]) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

async function report(args: Args, scenes: Scene[]) {
  const results = new Map<string, Map<string, Parsed | null>>(); // model → scene → parsed
  const meta = new Map<string, RunRecord[]>();
  for (const m of args.models) {
    const cache = await loadCache(args.out, m);
    const per = new Map<string, Parsed | null>();
    const recs: RunRecord[] = [];
    for (const s of scenes) {
      const r = cache.get(s.key);
      if (!r) continue;
      recs.push(r);
      let p: Parsed | null = null;
      if (r.ok && r.text) { try { p = analyze(r.text, s.photos.length); } catch { p = null; } }
      per.set(s.key, p);
    }
    results.set(m, per);
    meta.set(m, recs);
  }

  // Consensus: a genus is "consensus" for a scene if ≥ half of the models that
  // answered (baseline included as one voter) put it in their top guesses.
  const consensus = new Map<string, Label[]>();
  for (const s of scenes) {
    const votes = new Map<string, number>();
    let voters = 1;
    for (const g of genusSet(s.baseline)) votes.set(g, (votes.get(g) ?? 0) + 1);
    for (const m of args.models) {
      const p = results.get(m)?.get(s.key);
      if (!p) continue;
      voters++;
      for (const g of genusSet(topLabels(p))) votes.set(g, (votes.get(g) ?? 0) + 1);
    }
    consensus.set(s.key, [...votes].filter(([, v]) => v >= voters / 2).map(([genus]) => ({ genus, species: null, varieties: [], features: [], confidence: 1 })));
  }

  const rows: string[][] = [];
  const header = ["model", "ok", "empty", "avg clusters", "WMO-rejected", "genus F1 vs stored", "exact genus set", "species agree", "stored genus in any guess", "genus F1 vs consensus", "median latency", "cost"];
  // Baseline row vs consensus, for reference.
  const baseCons = newAgg();
  for (const s of scenes) score(baseCons, consensus.get(s.key)!, s.baseline);
  rows.push(["(stored predictions)", `${scenes.length}`, "0", (scenes.reduce((a, s) => a + s.baseline.length, 0) / scenes.length).toFixed(1), "—", "1.00", "100%", "100%", "100%", f1(baseCons), "—", "—"]);

  const json: Record<string, unknown> = {};
  for (const m of args.models) {
    const per = results.get(m)!;
    const recs = meta.get(m)!;
    const vsBase = newAgg();
    const vsCons = newAgg();
    let ok = 0, empty = 0, clusters = 0, raw = 0, kept = 0;
    for (const s of scenes) {
      const p = per.get(s.key);
      if (!p) continue;
      ok++;
      const labels = topLabels(p);
      if (labels.length === 0) empty++;
      clusters += labels.length;
      raw += p.rawGuesses; kept += p.keptGuesses;
      score(vsBase, s.baseline, labels, allGenera(p));
      score(vsCons, consensus.get(s.key)!, labels);
    }
    const lat = recs.filter((r) => r.ok).map((r) => r.latencyMs);
    const cost = recs.reduce((a, r) => a + (r.cost ?? 0), 0);
    rows.push([
      m, `${ok}/${recs.length}`, `${empty}`, ok ? (clusters / ok).toFixed(1) : "—",
      pct(raw - kept, raw), f1(vsBase), pct(vsBase.exact, vsBase.n), pct(vsBase.spMatch, vsBase.spN),
      pct(vsBase.top3Hit, vsBase.top3N), f1(vsCons), `${(median(lat) / 1000).toFixed(1)}s`, `$${cost.toFixed(3)}`,
    ]);
    json[m] = { ok, attempted: recs.length, empty, vsStored: vsBase, vsConsensus: vsCons, rawGuesses: raw, keptGuesses: kept, medianLatencyMs: median(lat), cost, errors: recs.filter((r) => !r.ok).map((r) => r.error) };
  }

  // Per-scene table.
  const sceneRows = scenes.map((s) => {
    const cells: Record<string, string> = { scene: s.key, stored: s.baseline.map(sk).join(", "), storedBy: s.baselineModels.join("+"), photos: `${s.photos.length}` };
    for (const m of args.models) {
      const p = results.get(m)?.get(s.key);
      cells[m] = p === undefined ? "(not run)" : p === null ? "(failed)" : topLabels(p).map(sk).join(", ") || "(empty)";
    }
    return cells;
  });

  await fs.writeFile(join(args.out, "summary.json"), JSON.stringify({ scenes: scenes.length, models: json, perScene: sceneRows }, null, 2));
  const csvEsc = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const cols = ["scene", "photos", "storedBy", "stored", ...args.models];
  await fs.writeFile(join(args.out, "per-scene.csv"), [cols.map(csvEsc).join(","), ...sceneRows.map((r) => cols.map((c) => csvEsc(r[c] ?? "")).join(","))].join("\n"));

  // Markdown summary.
  const md = [
    `| ${header.join(" | ")} |`, `|${header.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.join(" | ")} |`),
  ].join("\n");
  await fs.writeFile(join(args.out, "summary.md"), md + "\n");
  console.log("\n" + md + "\n");
  console.log(`Wrote ${join(args.out, "summary.md")}, summary.json, per-scene.csv`);
}

// ---------- export / import for non-OpenRouter classifiers (e.g. Claude subagents) ----------

/**
 * Writes each scene's photos to <dir>/scenes/<key>/<i>.jpg, the app's exact
 * system prompt + per-scene instruction to <dir>/prompt.md, and a scene list.
 * An external classifier writes its raw JSON reply to <dir>/out/<key>.json.
 */
async function exportScenes(dir: string, scenes: Scene[]): Promise<void> {
  await fs.mkdir(join(dir, "out"), { recursive: true });
  for (const s of scenes) {
    const sd = join(dir, "scenes", s.key);
    await fs.mkdir(sd, { recursive: true });
    await Promise.all(s.photos.map((b, i) => fs.writeFile(join(sd, `${i}.jpg`), b)));
  }
  const prompt = [
    "# System prompt (verbatim from the Sky Sight app)",
    "",
    buildSystemPrompt(),
    "",
    "# Per-scene user instruction",
    "",
    "Single photo: Detect every distinct cloud in this photo, box each one, and identify each as a JSON object conforming to the output format.",
    "",
    "N photos: These N photos are different angles/exposures of the SAME sky scene. Detect and box the clouds in each photo, cluster matching cloud types across the photos with shared letters, and identify each cluster. Return a JSON object conforming to the output format.",
    "",
    "Photo i in the scene folder is image index i (0.jpg is image 0).",
  ].join("\n");
  await fs.writeFile(join(dir, "prompt.md"), prompt);
  await fs.writeFile(
    join(dir, "scenes.json"),
    JSON.stringify(scenes.map((s) => ({ key: s.key, photos: s.photos.length })), null, 2)
  );
  console.log(`Exported ${scenes.length} scenes to ${dir}`);
}

/** Converts <dir>/out/<key>.json replies into this script's cache format under `model`. */
async function importAgent(out: string, model: string, dir: string, scenes: Scene[]): Promise<void> {
  const lines: string[] = [];
  let ok = 0;
  for (const s of scenes) {
    const f = join(dir, "out", `${s.key}.json`);
    if (!existsSync(f)) continue;
    const text = await fs.readFile(f, "utf8");
    let rec: RunRecord;
    try {
      parseJsonObject(text);
      rec = { model, scene: s.key, ok: true, text, latencyMs: 0, attempts: 1 };
      ok++;
    } catch (e) {
      rec = { model, scene: s.key, ok: false, error: `unparseable: ${(e as Error).message}`, latencyMs: 0, attempts: 1 };
    }
    lines.push(JSON.stringify(rec));
  }
  await fs.writeFile(cacheFile(out, model), lines.join("\n") + "\n");
  console.log(`Imported ${ok}/${lines.length} replies for ${model} (${scenes.length - lines.length} scenes missing).`);
}

// ---------- main ----------

async function main() {
  const args = parseArgs(process.argv.slice(2));
  await fs.mkdir(join(args.out, "raw"), { recursive: true });
  console.log(`Reading ${args.input} (read-only)…`);
  let scenes = await loadScenes(args.input);
  console.log(`${scenes.length} scenes from ${scenes.reduce((a, s) => a + s.sightingIds.length, 0)} sightings.`);
  if (args.limit) scenes = scenes.slice(0, args.limit);

  if (args.exportDir) {
    await exportScenes(args.exportDir, scenes);
    return;
  }
  if (args.importAgent) {
    await importAgent(args.out, args.importAgent.model, args.importAgent.dir, scenes);
  }

  if (!args.reportOnly) {
    const client = new OpenAI({
      apiKey: readApiKey(),
      baseURL: OPENROUTER_BASE_URL,
      defaultHeaders: { "HTTP-Referer": "https://github.com/sky-sight", "X-Title": "Sky Sight" },
      maxRetries: 0,
    });
    console.log(`Running ${args.models.length} model(s) on ${scenes.length} scene(s)…`);
    await Promise.all(args.models.map((m) => runModel(client, m, scenes, args.out, args.concurrency)));
  }
  await report(args, scenes);
}

main().catch((e) => {
  console.error("compare-models failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
