/**
 * Synthetic-data pilot for very rare cloud taxa.
 *
 *   generate  — text-to-image via OpenRouter, across realistic phone-photo scenarios
 *   judge     — BLIND classification of each image with the app's real prompt by a
 *               model from a different family than the generator; a pass means the
 *               target taxon appears in the judge's own validated guesses
 *   export    — write images + prompt for external judges (e.g. Claude subagents)
 *   report    — combine judges into review.html + summary
 *
 * Usage (from scripts/):
 *   npx tsx synthetic-pilot.ts generate --per-taxon 20
 *   npx tsx synthetic-pilot.ts judge --model deepseek/deepseek-v4.1-flash-1017
 *   npx tsx synthetic-pilot.ts export --dir <scratch dir>
 *   npx tsx synthetic-pilot.ts report --agent-dir "<name>=<dir with out/*.json>"
 *   npx tsx synthetic-pilot.ts generate --taxa velum --batch v3 --gen flare --per-taxon 50
 *   npx tsx synthetic-pilot.ts apply-review --file review-decisions.json   (from review.html)
 *
 * Every image is marked synthetic in manifest.jsonl. Never use these for evaluation.
 */
import { existsSync, mkdirSync, promises as fs, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import OpenAI from "openai";
import { buildClusters, parseJsonObject } from "../src/classification/parse";
import { buildSystemPrompt } from "../src/classification/prompts";
import type { VariantCluster } from "../src/classification/types";

const OUT = resolve("..", "data", "synthetic-pilot");
const GENERATORS = {
  gemini: "google/gemini-nano-banana-2.1",
  flare: "openai/gpt-image-2.6-flare",
} as const;
type GenKey = keyof typeof GENERATORS;

// ---------- what to generate ----------

interface PilotTaxon {
  id: string;
  difficulty: "easy" | "medium" | "hard";
  /** Where the taxon shows up in a validated observation. */
  slot: "genus" | "features" | "accessories";
  subject: string;
  /**
   * Optional variation axes. Each image takes one phrase per axis (seeded by its
   * file stem, so reruns are reproducible). Without axes every image of a taxon
   * gets the same subject text, and the generator collapses to one composition.
   */
  axes?: Record<string, string[]>;
  /** Appended after the variation, to steer away from known failure looks. */
  avoid?: string;
}

const TAXA: PilotTaxon[] = [
  {
    id: "silvagenitus",
    difficulty: "easy",
    slot: "genus",
    subject:
      "low cloud and mist forming directly above a forest canopy, wisps rising from the trees themselves after rain as moisture evaporates from the foliage (WMO special cloud 'silvagenitus' — the cloud is born from the forest)",
  },
  {
    id: "asperitas",
    difficulty: "medium",
    slot: "features",
    subject:
      "the underside of a cloud layer with well-defined, chaotic wave-like undulations, like looking up at a rough sea surface from below; the waves are not organized into parallel bands (WMO supplementary feature 'asperitas')",
  },
  {
    id: "velum",
    difficulty: "hard",
    slot: "accessories",
    subject:
      "cumuliform cloud with a velum: an accessory veil of cloud of great horizontal extent, attached to or just above the upper part of the cumuliform cloud, which grows up into and often pierces it (WMO accessory cloud 'velum'; not a small cap sitting on top like pileus)",
    // Derived from looking at real velum photos (Cloud Appreciation Society gallery,
    // WMO atlas). The first pilot produced near-identical "two centred towers with a
    // crisp white saucer through the middle"; real velum is far messier.
    axes: {
      host: [
        "a single large, lumpy cumulus congestus tower, off-centre in the frame",
        "a cluster of several cumulus towers of different heights merging into one another",
        "a mature cumulonimbus whose upper part is turning hazy and fibrous, partly hidden behind nearer cloud",
        "a line of building cumulus along the horizon, one tower clearly taller than the rest",
        "a broad, lumpy cumulus mass that is wider than it is tall",
      ],
      veil: [
        "the veil is a dull grey band draped across the tower, in the tower's shadow and darker than the sunlit cloud",
        "the veil is a soft, hazy, diffuse sheet with no sharp edges that fades gradually into the sky around it",
        "the veil spreads out to only one side of the tower and trails away downwind",
        "there are two thin veils stacked at slightly different heights on the same tower",
        "the veil is a broad flat shelf with a ragged, broken edge",
        "the veil is part of a wider grey stratiform layer that the tower has pushed up through",
        "the veil is seen almost edge-on as a narrow darker stripe across the brightly lit tower",
        "the veil is thinning and breaking into wisps while the tower keeps growing above it",
      ],
      height: [
        "the veil sits low on the tower, about a third of the way up",
        "the veil sits near the middle of the tower",
        // "close to the top, only the turrets poking through" was dropped: combined
        // with stacked veils it produced caps that read as pileus.
        "the veil sits about two-thirds of the way up, with a good part of the tower rising above it",
      ],
      framing: [
        "the cloud fills most of the frame and is cut off at one edge",
        "the cloud is distant and fairly small near the horizon, with plenty of empty sky above",
        "the rest of the sky has other clouds too, such as scattered altocumulus patches or thin cirrus",
        "the photo is framed a little carelessly, with the cloud off to one side",
      ],
      light: [
        "golden evening light colours the tower orange while the veil is in shadow",
        "a dull grey afternoon sky with soft, flat light",
        "the sun is behind the cloud, so the towers have dark undersides and bright edges",
        "bright midday sun in a deep blue sky",
        "a storm is building, with a grey rain shaft falling from the base of the cloud",
      ],
    },
    avoid:
      "The veil is NOT a perfectly symmetrical, crisp white disc or flying-saucer shape, and the scene is NOT a centred postcard composition of two identical towers.",
  },
];

/** How app users actually photograph the sky — ordinary, not cinematic. */
const SCENARIOS = [
  "taken from a car park with lamp posts and parked cars in the lower edge of the frame, no shop signs or logos",
  "taken through a slightly smudged living-room window, faint reflection visible",
  "taken from a suburban back garden with a wooden fence and trees, horizon slightly tilted",
  "taken from a roadside with power lines crossing the frame, flat overcast light",
  "taken from a beach in the early evening, a few people small in the distance",
  "taken looking up between city buildings on a street corner",
  "taken from a hiking trail with hills in the foreground",
  "taken from the edge of a farm field at midday in harsh sunlight",
  "taken from the passenger seat of a parked car, part of the windscreen frame visible",
  "taken in the early morning with slight lens flare from the low sun",
];

const STYLE =
  "An ordinary, unedited smartphone photo, as a casual user would take it to identify the cloud: natural colours, slightly imperfect exposure and framing, mild JPEG compression, no HDR look, not cinematic, no text, no logos or brand names, no watermark, no people in focus.";

// ---------- shared ----------

interface Row {
  file: string;
  taxon: string;
  /** Batch tag (e.g. "v2") so prompt revisions can be compared side by side. */
  batch?: string;
  /** Phrase chosen for each variation axis. */
  variation?: Record<string, string>;
  difficulty: string;
  scenario: string;
  prompt: string;
  generator: string;
  synthetic: true;
  costUsd?: number;
  createdAt: string;
  judges: Record<string, { pass: boolean; top: string; found: string[]; error?: string }>;
  /** Human review from review.html (via apply-review). Only "keep" rows go into training. */
  review?: "keep" | "reject";
}

const manifestPath = join(OUT, "manifest.jsonl");
function loadRows(): Row[] {
  if (!existsSync(manifestPath)) return [];
  const byFile = new Map<string, Row>();
  for (const l of readFileSync(manifestPath, "utf8").split("\n")) if (l.trim()) { const r = JSON.parse(l) as Row; byFile.set(r.file, r); }
  return [...byFile.values()];
}
const saveRows = (rows: Row[]) => fs.writeFile(manifestPath, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");

function apiKey(): string {
  const env = process.env.OPENROUTER_API_KEY ?? process.env.EXPO_PUBLIC_OPENROUTER_API_KEY;
  if (env) return env;
  const m = readFileSync(resolve("..", ".env"), "utf8").match(/^EXPO_PUBLIC_OPENROUTER_API_KEY\s*=\s*"?([^"\r\n]+)"?/m);
  if (!m) throw new Error("No OpenRouter key");
  return m[1].trim();
}
const client = () => new OpenAI({ apiKey: apiKey(), baseURL: "https://openrouter.ai/api/v1", maxRetries: 2, defaultHeaders: { "X-Title": "Sky Sight" } });

function flag(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : def;
}

// ---------- generate ----------

/** Deterministic PRNG seeded from a string, so a stem always gets the same variation. */
function rng(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 3432918353), h = (h << 13) | (h >>> 19);
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

function buildPrompt(t: PilotTaxon, scenario: string, seed: string): { prompt: string; variation?: Record<string, string> } {
  if (!t.axes) return { prompt: `${STYLE} The photo shows ${t.subject}. It was ${scenario}.` };
  const r = rng(seed);
  const variation = Object.fromEntries(Object.entries(t.axes).map(([k, opts]) => [k, opts[Math.floor(r() * opts.length)]]));
  const details = Object.values(variation).map((v) => v.charAt(0).toUpperCase() + v.slice(1) + ".").join(" ");
  return { prompt: `${STYLE} The photo shows ${t.subject}. ${details} ${t.avoid ?? ""} It was ${scenario}.`.replace(/\s+/g, " "), variation };
}

/** One image from the chosen backend, as raw bytes plus cost. */
async function generateImage(gen: GenKey, c: OpenAI, prompt: string): Promise<{ bytes: Buffer; cost?: number }> {
  if (gen === "flare") {
    // GPT Image models aren't served on chat completions; they use the images endpoint.
    const res = await fetch("https://openrouter.ai/api/v1/images/generations", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey()}`, "Content-Type": "application/json", "X-Title": "Sky Sight" },
      body: JSON.stringify({ model: GENERATORS.flare, prompt, size: "1536x1152", quality: "medium", n: 1 }),
    });
    const j = (await res.json()) as { data?: { b64_json?: string }[]; usage?: { cost?: number }; error?: { message?: string } };
    if (!res.ok || !j.data?.[0]?.b64_json) throw new Error(`HTTP ${res.status}: ${j.error?.message ?? "no image"}`);
    return { bytes: Buffer.from(j.data[0].b64_json, "base64"), cost: j.usage?.cost };
  }
  const res = (await c.chat.completions.create({
    model: GENERATORS.gemini,
    messages: [{ role: "user", content: prompt }],
    modalities: ["image", "text"],
    image_config: { aspect_ratio: "4:3" },
    usage: { include: true },
  } as never)) as unknown as { choices: { message: { images?: { image_url: { url: string } }[] } }[]; usage?: { cost?: number } };
  const url = res.choices?.[0]?.message?.images?.[0]?.image_url?.url;
  if (!url?.startsWith("data:image/")) throw new Error("no image in response");
  return { bytes: Buffer.from(url.slice(url.indexOf(",") + 1), "base64"), cost: res.usage?.cost };
}

async function generate(): Promise<void> {
  const perTaxon = Number(flag("--per-taxon", "20"));
  const gen = (flag("--gen", "gemini") as GenKey);
  if (!(gen in GENERATORS)) throw new Error(`--gen must be one of ${Object.keys(GENERATORS).join(", ")}`);
  const only = flag("--taxa")?.split(",");
  const batch = flag("--batch");
  mkdirSync(join(OUT, "images"), { recursive: true });
  const rows = loadRows();
  const c = client();
  for (const t of TAXA.filter((x) => !only || only.includes(x.id))) {
    for (let i = 0; i < perTaxon; i++) {
      // The original pilot's names stay as they were; tagged batches get their own.
      const stem = batch
        ? `images/${t.id}-${batch}-${gen}-${String(i).padStart(2, "0")}`
        : `images/${t.id}-${String(i).padStart(2, "0")}`;
      if (rows.some((r) => r.file.startsWith(stem + "."))) continue;
      const scenario = SCENARIOS[i % SCENARIOS.length];
      // Seed on taxon+batch+index (not generator) so both generators get the same prompts.
      const { prompt, variation } = buildPrompt(t, scenario, `${t.id}|${batch ?? ""}|${i}`);
      let saved = false;
      for (let attempt = 1; attempt <= 3 && !saved; attempt++) {
        try {
          const { bytes, cost } = await generateImage(gen, c, prompt);
          // The declared type isn't reliable; name the file by its actual bytes.
          const file = `${stem}.${bytes[0] === 0xff && bytes[1] === 0xd8 ? "jpg" : "png"}`;
          await fs.writeFile(join(OUT, file), bytes);
          const row: Row = { file, taxon: t.id, batch, variation, difficulty: t.difficulty, scenario, prompt, generator: GENERATORS[gen], synthetic: true, costUsd: cost, createdAt: new Date().toISOString(), judges: {} };
          rows.push(row);
          await fs.appendFile(manifestPath, JSON.stringify(row) + "\n");
          saved = true;
          console.log(`  ${file}  $${(cost ?? 0).toFixed(3)}`);
        } catch (e) {
          console.warn(`  ${stem} attempt ${attempt} failed: ${(e as Error).message}`);
        }
      }
    }
  }
  const cost = loadRows().reduce((a, r) => a + (r.costUsd ?? 0), 0);
  console.log(`Manifest has ${loadRows().length} images, total $${cost.toFixed(2)}`);
}

// ---------- judging ----------

/** Does the target taxon appear in any validated guess (any cluster, any rank)? */
function verdict(t: PilotTaxon, clusters: VariantCluster[]): { pass: boolean; top: string; found: string[] } {
  const found = new Set<string>();
  for (const c of clusters) for (const g of c.guesses) {
    const o = g.observation;
    if (o.genus) found.add(o.genus);
    for (const x of [...o.species, ...o.varieties, ...o.features, ...o.accessories]) found.add(x);
  }
  const top = clusters[0]?.guesses[0]?.observation;
  const topStr = top ? [top.genus, ...top.species, ...top.varieties, ...top.features, ...top.accessories].join(" ") : "(empty)";
  return { pass: found.has(t.id), top: topStr, found: [...found] };
}

const taxonOf = (id: string) => TAXA.find((t) => t.id === id)!;
const INSTRUCTION = "Detect every distinct cloud in this photo, box each one, and identify each as a JSON object conforming to the output format.";

async function judge(): Promise<void> {
  const model = flag("--model", "deepseek/deepseek-v4.1-flash-1017")!;
  const rows = loadRows();
  const c = client();
  for (const r of rows) {
    if (r.judges[model] && !r.judges[model].error) continue;
    const b64 = (await fs.readFile(join(OUT, r.file))).toString("base64");
    const mime = r.file.endsWith(".jpg") ? "image/jpeg" : "image/png";
    try {
      const res = await c.chat.completions.create({
        model,
        max_tokens: 6144,
        response_format: { type: "json_object" },
        reasoning: { effort: "low", exclude: true },
        messages: [
          { role: "system", content: buildSystemPrompt() },
          { role: "user", content: [{ type: "image_url", image_url: { url: `data:${mime};base64,${b64}` } }, { type: "text", text: INSTRUCTION }] },
        ],
      } as never) as unknown as { choices: { message: { content: string } }[] };
      const clusters = buildClusters(parseJsonObject(res.choices[0].message.content), 1);
      r.judges[model] = verdict(taxonOf(r.taxon), clusters);
    } catch (e) {
      r.judges[model] = { pass: false, top: "", found: [], error: (e as Error).message.slice(0, 200) };
    }
    console.log(`  ${r.file}: ${r.judges[model].pass ? "PASS" : "fail"}  top=${r.judges[model].top}`);
  }
  await saveRows(rows);
}

// ---------- export for agent judges ----------

async function exportForAgents(): Promise<void> {
  const dir = resolve(flag("--dir")!);
  mkdirSync(join(dir, "images"), { recursive: true });
  mkdirSync(join(dir, "out"), { recursive: true });
  // Neutral names in shuffled order so the judge can't read the taxon from the
  // filename or infer it from runs of consecutive images.
  const rows = loadRows().map((r) => ({ r, k: Math.random() })).sort((a, b) => a.k - b.k).map((x) => x.r);
  const key: Record<string, string> = {};
  for (const [i, r] of rows.entries()) {
    const id = `img${String(i).padStart(3, "0")}`;
    key[id] = r.file;
    await fs.copyFile(join(OUT, r.file), join(dir, "images", `${id}.${r.file.split(".").pop()}`));
  }
  await fs.writeFile(join(dir, "prompt.md"), `# System prompt (verbatim from the Sky Sight app)\n\n${buildSystemPrompt()}\n\n# Per-image instruction\n\n${INSTRUCTION}\n`);
  await fs.writeFile(join(dir, "key.json"), JSON.stringify(key, null, 2));
  console.log(`Exported ${rows.length} images (neutral names) to ${dir}`);
}

// ---------- report ----------

const groupOf = (r: Row) => `${r.taxon}${r.batch ? ` · ${r.batch}` : ""} · ${r.generator.split("/").pop()}`;

async function report(): Promise<void> {
  const rows = loadRows();
  // Optional agent judges: --agent-dir "name=dir" (dir has key.json and out/<id>.json)
  const agentArg = flag("--agent-dir");
  if (agentArg) {
    const [name, dir] = agentArg.split("=");
    const key = JSON.parse(readFileSync(join(dir, "key.json"), "utf8")) as Record<string, string>;
    for (const [id, file] of Object.entries(key)) {
      const r = rows.find((x) => x.file === file)!;
      const f = join(dir, "out", `${id}.json`);
      if (!existsSync(f)) { r.judges[name] = { pass: false, top: "", found: [], error: "missing" }; continue; }
      try { r.judges[name] = verdict(taxonOf(r.taxon), buildClusters(parseJsonObject(readFileSync(f, "utf8")), 1)); }
      catch (e) { r.judges[name] = { pass: false, top: "", found: [], error: (e as Error).message }; }
    }
    await saveRows(rows);
  }

  const judges = [...new Set(rows.flatMap((r) => Object.keys(r.judges)))];
  console.log(`\n| taxon | difficulty | images | ${judges.map((j) => `${j} pass`).join(" | ")} | both pass |`);
  console.log(`|---|---|---|${judges.map(() => "---").join("|")}|---|`);
  for (const t of TAXA) {
    const rs = rows.filter((r) => r.taxon === t.id);
    const cells = judges.map((j) => `${rs.filter((r) => r.judges[j]?.pass).length}/${rs.length}`);
    const both = rs.filter((r) => judges.every((j) => r.judges[j]?.pass)).length;
    console.log(`| ${t.id} | ${t.difficulty} | ${rs.length} | ${cells.join(" | ")} | ${both}/${rs.length} |`);
  }

  // review.html — open in a browser; images are referenced relatively.
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const cards = rows.map((r) => {
    const v = judges.map((j) => {
      const x = r.judges[j];
      return `<div class="j ${x?.pass ? "ok" : "no"}"><b>${esc(j.split("/").pop()!)}</b>: ${x ? (x.pass ? "✓ " : "✗ ") + esc(x.error ?? x.top) : "—"}</div>`;
    }).join("");
    return `<figure data-group="${groupOf(r)}" data-file="${esc(r.file)}" data-review="${r.review ?? ""}"><img src="${r.file}" loading="lazy"><figcaption><div class="rv"><button data-v="keep">Keep</button><button data-v="reject">Reject</button></div><div class="t">${r.taxon} · ${esc(r.file.split("/").pop()!)}</div><div class="s">${esc(r.scenario)}</div>${r.variation ? `<div class="s">${esc(Object.values(r.variation).join(" · "))}</div>` : ""}${v}</figcaption></figure>`;
  }).join("\n");
  const groups = [...new Set(rows.map(groupOf))];
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Synthetic pilot review</title>
<style>:root{--bg:#fff;--fg:#1a1a1a;--mut:#666;--ok:#1a7f37;--no:#b42318;--card:#f6f6f6}
@media (prefers-color-scheme:dark){:root{--bg:#111;--fg:#eee;--mut:#aaa;--ok:#4ac26b;--no:#ff7b72;--card:#1c1c1c}}
body{background:var(--bg);color:var(--fg);font:14px/1.4 system-ui,sans-serif;margin:16px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px}
figure{margin:0;background:var(--card);border-radius:8px;overflow:hidden}img{width:100%;display:block}
figcaption{padding:8px}.t{font-weight:600}.s{color:var(--mut);font-size:12px;margin-bottom:4px}
.j{font-size:12px}.ok{color:var(--ok)}.no{color:var(--no)}h2{margin-top:28px}
.bar{position:sticky;top:0;z-index:1;background:var(--bg);padding:8px 0;display:flex;flex-wrap:wrap;gap:8px;align-items:center;border-bottom:1px solid var(--card)}
button,select{font:inherit;padding:4px 10px;border-radius:6px;border:1px solid var(--mut);background:var(--card);color:var(--fg);cursor:pointer}
.rv{display:flex;gap:6px;margin-bottom:6px}
figure[data-state=keep]{outline:3px solid var(--ok)}figure[data-state=reject]{outline:3px solid var(--no)}figure[data-state=reject] img{opacity:.45}
figure[data-state=keep] [data-v=keep]{background:var(--ok);color:#fff;border-color:var(--ok)}
figure[data-state=reject] [data-v=reject]{background:var(--no);color:#fff;border-color:var(--no)}</style></head><body>
<h1>Synthetic pilot — ${rows.length} images</h1>
<p>Judges classified each image blind with the app's prompt. ✓ = the target taxon appeared in their own validated guesses.
Mark each image <b>Keep</b> only if the target cloud is clearly and correctly shown. Hover a card and press <kbd>k</kbd> / <kbd>r</kbd> as a shortcut.
Decisions are saved in this browser; when done, <b>Download decisions</b> and run <code>npx tsx synthetic-pilot.ts apply-review --file &lt;downloaded file&gt;</code>.</p>
<div class="bar"><span id="count"></span>
<select id="filter"><option value="all">Show all</option><option value="">Unreviewed</option><option value="keep">Kept</option><option value="reject">Rejected</option></select>
<button id="dl">Download decisions</button></div>
${groups.map((g) => `<h2>${esc(g)}</h2><div class="grid">${cards.split("\n").filter((c) => c.includes(`data-group="${g}"`)).join("\n")}</div>`).join("\n")}
<script>
const KEY = "synthetic-pilot-review";
let saved = {};
try { saved = JSON.parse(localStorage.getItem(KEY) || "{}"); } catch {}
const figs = [...document.querySelectorAll("figure")];
const state = (f) => saved[f.dataset.file] ?? f.dataset.review ?? "";
function paint() {
  const filter = document.getElementById("filter").value;
  let k = 0, r = 0;
  for (const f of figs) {
    const s = state(f); f.dataset.state = s;
    if (s === "keep") k++; else if (s === "reject") r++;
    f.style.display = filter === "all" || filter === s ? "" : "none";
  }
  document.getElementById("count").textContent = k + " kept · " + r + " rejected · " + (figs.length - k - r) + " unreviewed";
}
function set(f, v) {
  saved[f.dataset.file] = state(f) === v ? "" : v; // clicking again clears
  try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch {}
  paint();
}
for (const f of figs) f.querySelectorAll("[data-v]").forEach((b) => b.onclick = () => set(f, b.dataset.v));
let hovered = null;
for (const f of figs) { f.onmouseenter = () => hovered = f; f.onmouseleave = () => { if (hovered === f) hovered = null; }; }
document.addEventListener("keydown", (e) => { if (hovered && (e.key === "k" || e.key === "r")) set(hovered, e.key === "k" ? "keep" : "reject"); });
document.getElementById("filter").onchange = paint;
document.getElementById("dl").onclick = () => {
  const out = {};
  for (const f of figs) { const s = state(f); if (s) out[f.dataset.file] = s; }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 2)], { type: "application/json" }));
  a.download = "review-decisions.json"; a.click();
};
paint();
</script>
</body></html>`;
  await fs.writeFile(join(OUT, "review.html"), html);
  console.log(`\nWrote ${join(OUT, "review.html")}`);
}

// ---------- apply-review ----------

/** Merge keep/reject decisions downloaded from review.html into the manifest. */
async function applyReview(): Promise<void> {
  const file = resolve(flag("--file", join(OUT, "review-decisions.json"))!);
  const decisions = JSON.parse(readFileSync(file, "utf8")) as Record<string, string>;
  const rows = loadRows();
  let n = 0;
  for (const r of rows) {
    const d = decisions[r.file];
    if (d === "keep" || d === "reject") { r.review = d; n++; }
    else if (d === "") delete r.review;
  }
  await saveRows(rows);
  console.log(`Applied ${n} decisions from ${file}`);
  const byGroup = new Map<string, { keep: number; reject: number; total: number }>();
  for (const r of rows) {
    const g = byGroup.get(groupOf(r)) ?? { keep: 0, reject: 0, total: 0 };
    g.total++; if (r.review === "keep") g.keep++; if (r.review === "reject") g.reject++;
    byGroup.set(groupOf(r), g);
  }
  for (const [g, c] of byGroup) console.log(`  ${g.padEnd(40)} keep ${c.keep}  reject ${c.reject}  unreviewed ${c.total - c.keep - c.reject}`);
}

const cmd = process.argv[2];
const run = { generate, judge, export: exportForAgents, report, "apply-review": applyReview }[cmd as "generate"];
if (!run) { console.error("Usage: synthetic-pilot.ts generate|judge|export|report|apply-review [flags]"); process.exit(1); }
run().catch((e) => { console.error(e); process.exit(1); });
