/**
 * Genus-accuracy test for candidate dataset labellers, on images that already
 * have human genus labels (CCSN folders, GLOBE CLOUD GAZE crowd votes).
 *
 *   python label-eval-sample.py                      # builds data/label-eval/
 *   npx tsx label-eval.ts --models google/gemini-4-hydrogen,deepseek/deepseek-v4.1-flash-1017
 *   npx tsx label-eval.ts --report-only --models ...
 *   npx tsx label-eval.ts --import-suggestions <dir>  # Opus hints (key.json + out/*.json), then rebuild the page
 *   npx tsx label-eval.ts --make-page                # data/label-eval/label.html: hand-label ~200 images
 *   npx tsx label-eval.ts --human <human-genus-labels.json>   # score models + dataset labels vs you
 *
 * Each model sees the image with the app's own prompt and is NOT told the label.
 * "Primary" = the detected cloud cluster with the largest total box area, since
 * a photo filed under one genus often contains several cloud types.
 */
import { existsSync, promises as fs, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import OpenAI from "openai";
import { buildClusters, parseJsonObject } from "../src/classification/parse";
import { buildSystemPrompt } from "../src/classification/prompts";
import type { VariantCluster } from "../src/classification/types";

const DIR = resolve("..", "data", "label-eval");
const INSTRUCTION = "Detect every distinct cloud in this photo, box each one, and identify each as a JSON object conforming to the output format.";

interface Sample { id: string; file: string; source: "ccsn" | "globe"; label: string; accept: string[] }
interface Rec { id: string; ok: boolean; text?: string; error?: string; cost?: number }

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
/** A model key may carry a prompt variant: "vendor/model@guide" adds the mini cloud guide to the system prompt. */
const GUIDE = readFileSync(resolve("prompts", "cloud-guide.md"), "utf8");
function splitKey(key: string): { model: string; guide: boolean } {
  const [model, variant] = key.split("@");
  return { model, guide: variant === "guide" };
}
const rawPath = (model: string) => join(DIR, "raw", model.replace(/[/:]/g, "_") + ".jsonl");

function loadRaw(model: string): Map<string, Rec> {
  const m = new Map<string, Rec>();
  if (!existsSync(rawPath(model))) return m;
  for (const l of readFileSync(rawPath(model), "utf8").split("\n")) if (l.trim()) { const r = JSON.parse(l) as Rec; m.set(r.id, r); }
  return m;
}

async function classify(client: OpenAI, key: string, s: Sample): Promise<Rec> {
  const { model, guide } = splitKey(key);
  const system = guide ? `${buildSystemPrompt()}\n\n${GUIDE}` : buildSystemPrompt();
  const b64 = (await fs.readFile(join(DIR, s.file))).toString("base64");
  let last = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = (await client.chat.completions.create({
        model,
        reasoning: { effort: "low", exclude: true }, // same settings as the app
        usage: { include: true },
        max_tokens: 6144,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: [{ type: "image_url", image_url: { url: `data:image/jpeg;base64,${b64}` } }, { type: "text", text: INSTRUCTION }] },
        ],
      } as never, { timeout: 180_000 })) as OpenAI.Chat.Completions.ChatCompletion & { usage?: { cost?: number } };
      const text = res.choices?.[0]?.message?.content ?? "";
      if (!text) throw new Error(`empty (finish: ${res.choices?.[0]?.finish_reason})`);
      parseJsonObject(text);
      return { id: s.id, ok: true, text, cost: res.usage?.cost };
    } catch (e) {
      last = (e as Error).message.slice(0, 200);
    }
  }
  return { id: s.id, ok: false, error: last };
}

async function run(model: string, samples: Sample[], concurrency: number): Promise<void> {
  await fs.mkdir(join(DIR, "raw"), { recursive: true });
  const done = loadRaw(model);
  const todo = samples.filter((s) => !done.get(s.id)?.ok);
  console.log(`${model}: ${todo.length} to classify`);
  const client = new OpenAI({ apiKey: apiKey(), baseURL: "https://openrouter.ai/api/v1", maxRetries: 2, defaultHeaders: { "X-Title": "Sky Sight" } });
  let i = 0, n = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (i < todo.length) {
      const s = todo[i++];
      const r = await classify(client, model, s);
      await fs.appendFile(rawPath(model), JSON.stringify(r) + "\n");
      if (++n % 25 === 0 || !r.ok) console.log(`  ${n}/${todo.length}${r.ok ? "" : `  FAIL ${s.id}: ${r.error}`}`);
    }
  }));
}

// ---------- scoring ----------

const area = (c: VariantCluster) => c.detections.reduce((a, d) => a + d.box.w * d.box.h, 0);
function genera(text: string | undefined): { primary: string | null; all: string[] } {
  if (!text) return { primary: null, all: [] };
  try {
    const cs = buildClusters(parseJsonObject(text), 1);
    if (!cs.length) return { primary: null, all: [] };
    const primary = [...cs].sort((a, b) => area(b) - area(a))[0].guesses[0].observation.genus;
    return { primary, all: [...new Set(cs.map((c) => c.guesses[0].observation.genus))] };
  } catch { return { primary: null, all: [] }; }
}
const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : "—");
const short = (m: string) => m.split("/").pop()!;

function report(models: string[], samples: Sample[]): string {
  const out: string[] = [];
  const preds = models.map((m) => { const raw = loadRaw(m); return new Map(samples.map((s) => [s.id, genera(raw.get(s.id)?.text)])); });
  const costs = models.map((m) => [...loadRaw(m).values()].reduce((a, r) => a + (r.cost ?? 0), 0));

  for (const src of ["ccsn", "globe"] as const) {
    const ss = samples.filter((s) => s.source === src);
    out.push(`\n## ${src.toUpperCase()} (${ss.length} images)\n`);
    out.push(`| class | n | ${models.map((m) => `${short(m)} primary | ${short(m)} any`).join(" | ")} |`);
    out.push(`|---|---|${models.map(() => "---|---").join("|")}|`);
    const labels = [...new Set(ss.map((s) => s.label))];
    for (const lab of [...labels, "ALL"]) {
      const g = lab === "ALL" ? ss : ss.filter((s) => s.label === lab);
      const cells = models.map((_, k) => {
        const p = g.filter((s) => s.accept.includes(preds[k].get(s.id)!.primary ?? "")).length;
        const a = g.filter((s) => preds[k].get(s.id)!.all.some((x) => s.accept.includes(x))).length;
        return `${pct(p, g.length)} | ${pct(a, g.length)}`;
      });
      out.push(`| ${lab === "ALL" ? "**all**" : lab} | ${g.length} | ${cells.join(" | ")} |`);
    }
  }

  // Confusions: label -> primary prediction, per model (wrong ones only).
  for (const [k, m] of models.entries()) {
    const conf = new Map<string, number>();
    for (const s of samples) {
      const p = preds[k].get(s.id)!.primary ?? "(none)";
      if (!s.accept.includes(p)) conf.set(`${s.label} → ${p}`, (conf.get(`${s.label} → ${p}`) ?? 0) + 1);
    }
    out.push(`\n**${short(m)} top confusions:** ${[...conf].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([c, n]) => `${c} (${n})`).join(", ")}`);
  }

  if (models.length === 2) {
    const [A, B] = preds;
    let agree = 0, agreeRight = 0, bothWrongSame = 0, disagree = 0, aRightOnDis = 0, bRightOnDis = 0;
    for (const s of samples) {
      const a = A.get(s.id)!.primary, b = B.get(s.id)!.primary;
      if (a && a === b) { agree++; if (s.accept.includes(a)) agreeRight++; else bothWrongSame++; }
      else { disagree++; if (s.accept.includes(a ?? "")) aRightOnDis++; if (s.accept.includes(b ?? "")) bRightOnDis++; }
    }
    out.push(`\n## Two-model filter (primary genus)\n`);
    out.push(`- Agree on ${agree}/${samples.length} (${pct(agree, samples.length)}); when they agree, matches the label ${pct(agreeRight, agree)} (both wrong the same way: ${bothWrongSame}).`);
    out.push(`- Disagree on ${disagree}: ${short(models[0])} right ${aRightOnDis}, ${short(models[1])} right ${bRightOnDis}.`);
  }
  out.push(`\nCost: ${models.map((m, k) => `${short(m)} $${costs[k].toFixed(2)}`).join(", ")}; failures: ${models.map((m) => `${short(m)} ${[...loadRaw(m).values()].filter((r) => !r.ok).length}`).join(", ")}`);
  return out.join("\n");
}

/** Baseline vs "@guide" for each model on the same images: accuracy change, flips, cross-model agreement. */
function guideComparison(models: string[], samples: Sample[]): string {
  const out = ["\n## Effect of the mini guide\n"];
  const predsOf = (m: string) => { const raw = loadRaw(m); return new Map(samples.map((s) => [s.id, genera(raw.get(s.id)?.text).primary])); };
  const ok = (s: Sample, p: string | null | undefined) => !!p && s.accept.includes(p);
  const bases = [...new Set(models.map((m) => splitKey(m).model))].filter((b) => models.includes(b) && models.includes(`${b}@guide`));
  out.push("| model | source | without guide | with guide | change | fixed | broken |", "|---|---|---|---|---|---|---|");
  for (const b of bases) {
    const A = predsOf(b), B = predsOf(`${b}@guide`);
    for (const src of ["ccsn", "globe", "all"] as const) {
      const ss = samples.filter((s) => src === "all" || s.source === src);
      const a = ss.filter((s) => ok(s, A.get(s.id))).length, g = ss.filter((s) => ok(s, B.get(s.id))).length;
      const fixed = ss.filter((s) => !ok(s, A.get(s.id)) && ok(s, B.get(s.id))).length;
      const broken = ss.filter((s) => ok(s, A.get(s.id)) && !ok(s, B.get(s.id))).length;
      out.push(`| ${short(b)} | ${src} (${ss.length}) | ${pct(a, ss.length)} | ${pct(g, ss.length)} | ${g >= a ? "+" : ""}${Math.round((100 * (g - a)) / ss.length)} pts | ${fixed} | ${broken} |`);
    }
  }
  // Per class, summed over models.
  out.push("\nPer dataset class (all models pooled; share of images right without → with guide):\n", "| source | class | n | without | with |", "|---|---|---|---|---|");
  for (const src of ["ccsn", "globe"] as const) {
    for (const lab of [...new Set(samples.filter((s) => s.source === src).map((s) => s.label))]) {
      const ss = samples.filter((s) => s.source === src && s.label === lab);
      let a = 0, g = 0;
      for (const b of bases) { const A = predsOf(b), B = predsOf(`${b}@guide`); a += ss.filter((s) => ok(s, A.get(s.id))).length; g += ss.filter((s) => ok(s, B.get(s.id))).length; }
      const n = ss.length * bases.length;
      out.push(`| ${src} | ${lab} | ${ss.length} | ${pct(a, n)} | ${pct(g, n)} |`);
    }
  }
  if (bases.length >= 2) {
    const agree = (keys: string[]) => { const P = keys.map(predsOf); return samples.filter((s) => P[0].get(s.id) && P.every((p) => p.get(s.id) === P[0].get(s.id))).length; };
    out.push(`\nAll ${bases.length} models give the same primary genus: ${pct(agree(bases), samples.length)} without the guide, ${pct(agree(bases.map((b) => `${b}@guide`)), samples.length)} with it.`);
  }
  return out.join("\n");
}

// ---------- human labelling page ----------

/** Deterministic shuffle so the page always shows the same images in the same order. */
function seededShuffle<T>(xs: T[], seed: number): T[] {
  const a = [...xs];
  let h = seed >>> 0;
  const r = () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) + 0x6d2b79f5) >>> 0) / 4294967296;
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** ~200 images, stratified by dataset label, shuffled so runs of one class don't give the label away. */
function humanSubset(samples: Sample[]): Sample[] {
  const perLabel: Record<string, number> = { ccsn: 9, globe: 17 }; // 11×9 + 6×17 = 201
  const picked: Sample[] = [];
  for (const lab of [...new Set(samples.map((s) => s.label))]) {
    const g = samples.filter((s) => s.label === lab);
    picked.push(...seededShuffle(g, lab.length * 7919 + g.length).slice(0, perLabel[g[0].source]));
  }
  return seededShuffle(picked, 20261207);
}

const CHOICES: { id: string; key: string; name: string; hint: string }[] = [
  { id: "cirrus", key: "1", name: "Cirrus", hint: "High, white, wispy filaments or streaks; silky, hair-like." },
  { id: "cirrocumulus", key: "2", name: "Cirrocumulus", hint: "High, thin; tiny grains or ripples, no shading. Each element smaller than a fingertip at arm's length." },
  { id: "cirrostratus", key: "3", name: "Cirrostratus", hint: "High, thin, whitish veil over much of the sky; often makes a halo." },
  { id: "altocumulus", key: "4", name: "Altocumulus", hint: "Mid-level patches or rolls with shading; elements about one to three fingers wide at arm's length." },
  { id: "altostratus", key: "5", name: "Altostratus", hint: "Grey or bluish sheet; sun looks like it's behind frosted glass, no halo." },
  { id: "nimbostratus", key: "6", name: "Nimbostratus", hint: "Thick, dark, featureless layer with steady rain or snow." },
  { id: "stratocumulus", key: "7", name: "Stratocumulus", hint: "Low lumpy grey/white patches or layer with dark parts; elements wider than three fingers." },
  { id: "stratus", key: "8", name: "Stratus", hint: "Low, uniform grey layer, like lifted fog; maybe drizzle." },
  { id: "cumulus", key: "9", name: "Cumulus", hint: "Detached, puffy, sharp-edged heaps with flat bases; cauliflower tops." },
  { id: "cumulonimbus", key: "0", name: "Cumulonimbus", hint: "Huge towering storm cloud; anvil or fibrous top, often rain shafts." },
  { id: "homogenitus", key: "c", name: "Contrails", hint: "Aircraft condensation trails (homogenitus)." },
  { id: "none", key: "n", name: "No cloud / can't tell", hint: "Clear sky, not a sky photo, or impossible to judge." },
];

const SUGGEST_PATH = join(DIR, "opus-suggestions.json");
interface Suggestion { suggestions: { genus: string; p: number }[]; note?: string }

/** Map an agent output dir (key.json + out/<neutral id>.json) to sample ids. */
async function importSuggestions(dir: string): Promise<void> {
  const key = JSON.parse(readFileSync(join(dir, "key.json"), "utf8")) as Record<string, string>;
  const valid = new Set(CHOICES.map((c) => c.id));
  const out: Record<string, Suggestion> = {};
  const missing: string[] = [];
  for (const [neutral, id] of Object.entries(key)) {
    const f = join(dir, "out", `${neutral}.json`);
    if (!existsSync(f)) { missing.push(neutral); continue; }
    try {
      const j = JSON.parse(readFileSync(f, "utf8")) as Suggestion;
      const sug = (j.suggestions ?? []).filter((x) => valid.has(x.genus) && typeof x.p === "number").slice(0, 3);
      if (sug.length) out[id] = { suggestions: sug, note: j.note?.slice(0, 160) }; else missing.push(neutral);
    } catch { missing.push(neutral); }
  }
  await fs.writeFile(SUGGEST_PATH, JSON.stringify(out, null, 1));
  console.log(`Imported suggestions for ${Object.keys(out).length}/${Object.keys(key).length} images${missing.length ? `; missing/invalid: ${missing.join(", ")}` : ""}`);
}

async function makePage(samples: Sample[]): Promise<void> {
  const items = humanSubset(samples).map((s) => ({ id: s.id, file: s.file }));
  const suggest = existsSync(SUGGEST_PATH) ? JSON.parse(readFileSync(SUGGEST_PATH, "utf8")) : {};
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Cloud genus labelling</title>
<style>
:root{--bg:#fafaf9;--fg:#1c1917;--mut:#78716c;--card:#fff;--line:#e7e5e4;--acc:#2563eb;--accfg:#fff;--warn:#b45309}
@media (prefers-color-scheme:dark){:root{--bg:#121212;--fg:#f5f5f4;--mut:#a8a29e;--card:#1e1e1e;--line:#333;--acc:#60a5fa;--accfg:#0b1220;--warn:#fbbf24}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.4 system-ui,sans-serif}
.wrap{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:16px;padding:16px;height:100vh}
@media (max-width:900px){.wrap{grid-template-columns:1fr;height:auto}}
.stage{display:flex;flex-direction:column;min-height:0}
.imgbox{flex:1;min-height:300px;display:flex;align-items:center;justify-content:center;background:#000;border-radius:10px;overflow:hidden}
.imgbox img{max-width:100%;max-height:100%;object-fit:contain}
.bar{display:flex;gap:8px;align-items:center;margin-top:10px;flex-wrap:wrap}
.bar .grow{flex:1}.prog{height:6px;background:var(--line);border-radius:3px;overflow:hidden;margin-top:8px}.prog i{display:block;height:100%;background:var(--acc)}
button{font:inherit;color:var(--fg);background:var(--card);border:1px solid var(--line);border-radius:8px;padding:6px 10px;cursor:pointer;text-align:left}
button:hover{border-color:var(--acc)}
.side{overflow:auto;display:flex;flex-direction:column;gap:6px}
.choice{display:grid;grid-template-columns:28px 1fr;gap:2px 8px;padding:7px 10px}
.choice kbd{grid-row:span 2;align-self:center;text-align:center;font:600 13px ui-monospace,monospace;border:1px solid var(--line);border-radius:5px;padding:2px 0}
.choice b{font-weight:600}.choice small{color:var(--mut);font-size:12px}
.choice.sel{background:var(--acc);color:var(--accfg);border-color:var(--acc)}.choice.sel small{color:var(--accfg);opacity:.85}
.unsure.on{border-color:var(--warn);color:var(--warn);font-weight:600}
.help{color:var(--mut);font-size:13px}
.choice{position:relative}.choice .pct{position:absolute;right:8px;top:6px;font:600 12px ui-monospace,monospace;color:var(--acc)}
.choice.likely{border-color:var(--acc);background:color-mix(in srgb,var(--acc) 12%,var(--card))}
.choice.likely.top{border-width:2px}
.choice.sel .pct{color:var(--accfg)}
#note{color:var(--mut);font-size:13px;font-style:italic;min-height:1.2em}
</style></head><body>
<div class="wrap">
  <div class="stage">
    <div class="imgbox"><img id="img" alt="Sky photo to label"></div>
    <div class="prog"><i id="progbar"></i></div>
    <div class="bar">
      <button id="prev">← Prev</button><button id="next">Next →</button><button id="skip">Next unlabelled</button>
      <span class="grow"></span><span id="pos"></span>
    </div>
    <div class="bar"><span class="help">Label the cloud type that covers the <b>most</b> of the sky in the photo. Press a key or click; it moves on automatically.
    Highlighted options are Opus's guesses (with its confidence); they're hints, not answers, and <kbd>s</kbd> hides them.
    <kbd>u</kbd> marks "unsure", <kbd>←</kbd>/<kbd>→</kbd> move, <kbd>Backspace</kbd> clears. Answers save in this browser as you go.</span></div>
    <div class="bar"><span id="note"></span></div>
    <div class="bar"><button id="unsure" class="unsure">Unsure (u)</button><button id="togglesug">Hide suggestions (s)</button><span class="grow"></span><span id="count"></span><button id="dl">Download labels</button></div>
  </div>
  <div class="side" id="choices"></div>
</div>
<script>
const ITEMS = ${JSON.stringify(items)};
const CHOICES = ${JSON.stringify(CHOICES)};
const SUGGEST = ${JSON.stringify(suggest)};
let showSug = true;
const KEY = "sky-sight-human-genus-v1";
let labels = {}; try { labels = JSON.parse(localStorage.getItem(KEY) || "{}"); } catch {}
let i = 0;
const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(labels)); } catch {} };
const box = document.getElementById("choices");
for (const c of CHOICES) {
  const b = document.createElement("button"); b.className = "choice"; b.dataset.id = c.id;
  b.innerHTML = "<kbd>" + c.key + "</kbd><b>" + c.name + "</b><small>" + c.hint + "</small>";
  b.onclick = () => choose(c.id); box.appendChild(b);
}
function firstUnlabelled(from) { for (let k = 0; k < ITEMS.length; k++) { const j = (from + k) % ITEMS.length; if (!labels[ITEMS[j].id]?.genus) return j; } return -1; }
function show() {
  const it = ITEMS[i], l = labels[it.id] || {};
  document.getElementById("img").src = it.file;
  document.getElementById("pos").textContent = (i + 1) + " / " + ITEMS.length;
  const sug = showSug ? (SUGGEST[it.id]?.suggestions || []) : [];
  for (const b of box.children) {
    b.classList.toggle("sel", b.dataset.id === l.genus);
    const k = sug.findIndex((x) => x.genus === b.dataset.id);
    b.classList.toggle("likely", k >= 0); b.classList.toggle("top", k === 0);
    let pc = b.querySelector(".pct"); if (!pc) { pc = document.createElement("span"); pc.className = "pct"; b.appendChild(pc); }
    pc.textContent = k >= 0 ? Math.round(100 * sug[k].p) + "%" : "";
  }
  document.getElementById("note").textContent = showSug && SUGGEST[it.id]?.note ? "Opus: " + SUGGEST[it.id].note : "";
  document.getElementById("togglesug").textContent = (showSug ? "Hide" : "Show") + " suggestions (s)";
  document.getElementById("unsure").classList.toggle("on", !!l.unsure);
  const n = ITEMS.filter((x) => labels[x.id]?.genus).length;
  document.getElementById("count").textContent = n + " labelled";
  document.getElementById("progbar").style.width = (100 * n / ITEMS.length) + "%";
  const nx = ITEMS[i + 1]; if (nx) new Image().src = nx.file; // preload
}
function choose(g) {
  const id = ITEMS[i].id; labels[id] = { ...(labels[id] || {}), genus: g, sawSuggestions: showSug && !!SUGGEST[id] }; persist();
  if (i < ITEMS.length - 1) i++; show();
}
function toggleUnsure() { const id = ITEMS[i].id; labels[id] = { ...(labels[id] || {}), unsure: !labels[id]?.unsure }; persist(); show(); }
document.getElementById("prev").onclick = () => { if (i > 0) i--; show(); };
document.getElementById("next").onclick = () => { if (i < ITEMS.length - 1) i++; show(); };
document.getElementById("skip").onclick = () => { const j = firstUnlabelled(i + 1); if (j >= 0) { i = j; show(); } };
document.getElementById("unsure").onclick = toggleUnsure;
document.getElementById("togglesug").onclick = () => { showSug = !showSug; show(); };
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const c = CHOICES.find((x) => x.key === e.key.toLowerCase());
  if (c) { choose(c.id); e.preventDefault(); }
  else if (e.key === "u") toggleUnsure();
  else if (e.key === "s") { showSug = !showSug; show(); }
  else if (e.key === "ArrowLeft") { if (i > 0) i--; show(); }
  else if (e.key === "ArrowRight") { if (i < ITEMS.length - 1) i++; show(); }
  else if (e.key === "Backspace") { delete labels[ITEMS[i].id]; persist(); show(); e.preventDefault(); }
});
document.getElementById("dl").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(labels, null, 1)], { type: "application/json" }));
  a.download = "human-genus-labels.json"; a.click();
};
const start = firstUnlabelled(0); i = start >= 0 ? start : 0; show();
</script></body></html>`;
  await fs.writeFile(join(DIR, "label.html"), html);
  console.log(`Wrote ${join(DIR, "label.html")} (${items.length} images)`);
}

/** Score models — and the datasets' own labels — against your hand labels. */
function scoreHuman(models: string[], samples: Sample[], file: string): string {
  const human = JSON.parse(readFileSync(file, "utf8")) as Record<string, { genus?: string; unsure?: boolean }>;
  const ids = new Set(Object.keys(human).filter((id) => human[id].genus && human[id].genus !== "none"));
  const ss = samples.filter((s) => ids.has(s.id));
  const opus = existsSync(SUGGEST_PATH) ? (JSON.parse(readFileSync(SUGGEST_PATH, "utf8")) as Record<string, Suggestion>) : null;
  const sure = ss.filter((s) => !human[s.id].unsure);
  const preds = models.map((m) => { const raw = loadRaw(m); return new Map(ss.map((s) => [s.id, genera(raw.get(s.id)?.text)])); });
  // GLOBE labels are merged classes, so the dataset label counts as right if it allows your genus.
  const datasetRight = (s: Sample) => s.accept.includes(human[s.id].genus!);
  const row = (name: string, set: Sample[], ok: (s: Sample) => boolean) => {
    const by = (src: string) => { const g = set.filter((s) => s.source === src); return `${pct(g.filter(ok).length, g.length)} (${g.length})`; };
    return `| ${name} | ${pct(set.filter(ok).length, set.length)} | ${by("ccsn")} | ${by("globe")} |`;
  };
  const out = [`## Against your labels (${ss.length} images; ${sure.length} not marked unsure; ${Object.values(human).filter((h) => h.genus === "none").length} "no cloud / can't tell" excluded)\n`];
  for (const [title, set] of [["All labelled", ss], ["Excluding 'unsure'", sure]] as const) {
    out.push(`### ${title}\n`, `| labeller | overall | CCSN | GLOBE |`, `|---|---|---|---|`);
    for (const [k, m] of models.entries()) out.push(row(`${short(m)} (primary)`, set, (s) => preds[k].get(s.id)!.primary === human[s.id].genus));
    for (const [k, m] of models.entries()) out.push(row(`${short(m)} (any cloud)`, set, (s) => preds[k].get(s.id)!.all.includes(human[s.id].genus!)));
    if (opus) out.push(row("opus suggestion #1 (shown to you)", set, (s) => opus[s.id]?.suggestions[0]?.genus === human[s.id].genus),
      row("opus any of its suggestions", set, (s) => !!opus[s.id]?.suggestions.some((x) => x.genus === human[s.id].genus)));
    out.push(row("dataset's own label", set, datasetRight), "");
  }
  if (models.length === 2) {
    const agree = ss.filter((s) => preds[0].get(s.id)!.primary && preds[0].get(s.id)!.primary === preds[1].get(s.id)!.primary);
    out.push(`Two-model filter: models agree on ${agree.length}/${ss.length}; of those, ${pct(agree.filter((s) => preds[0].get(s.id)!.primary === human[s.id].genus).length, agree.length)} match you.`);
  }
  for (const [k, m] of models.entries()) {
    const conf = new Map<string, number>();
    for (const s of ss) { const p = preds[k].get(s.id)!.primary ?? "(none)"; if (p !== human[s.id].genus) conf.set(`${human[s.id].genus} → ${p}`, (conf.get(`${human[s.id].genus} → ${p}`) ?? 0) + 1); }
    out.push(`\n**${short(m)} mistakes (your label → model):** ${[...conf].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([c, n]) => `${c} (${n})`).join(", ")}`);
  }
  return out.join("\n");
}

async function main(): Promise<void> {
  const models = (flag("--models") ?? "google/gemini-4-hydrogen,deepseek/deepseek-v4.1-flash-1017").split(",");
  const all = JSON.parse(readFileSync(join(DIR, "samples.json"), "utf8")) as Sample[];
  // --subset human: the 201-image stratified subset from the labelling page.
  const samples = flag("--subset") === "human" ? humanSubset(all) : all;
  const sugDir = flag("--import-suggestions");
  if (sugDir) { await importSuggestions(resolve(sugDir)); return makePage(samples); }
  if (process.argv.includes("--make-page")) return makePage(samples);
  const humanFile = flag("--human");
  if (humanFile) {
    const md = scoreHuman(models, samples, resolve(humanFile));
    await fs.writeFile(join(DIR, "human-report.md"), md);
    console.log(md);
    return;
  }
  if (!process.argv.includes("--report-only")) {
    await Promise.all(models.map((m) => run(m, samples, Number(flag("--concurrency") ?? 6))));
  }
  const md = report(models, samples) + (models.some((m) => m.includes("@")) ? guideComparison(models, samples) : "");
  await fs.writeFile(join(DIR, flag("--out") ?? "report.md"), md);
  console.log(md);
}
main().catch((e) => { console.error(e); process.exit(1); });
