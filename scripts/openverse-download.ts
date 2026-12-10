/**
 * Download openly licensed Flickr photos of rare cloud taxa via Openverse
 * (api.openverse.org), with full attribution records.
 *
 * Only CC0, Public Domain Mark, and CC BY results are requested (no ShareAlike,
 * NonCommercial, NoDerivatives). Openverse is used instead of the Flickr API
 * because it needs no Flickr key (Flickr's free keys are non-commercial only)
 * and filters by license server-side.
 *
 * Output: data/openverse/ (separate from data/commons/ so the two downloaders
 * never write the same manifest). Same manifest schema as commons-download.ts,
 * plus `source` and `searchQuery`.
 *
 * Labels are WEAK and noisier than Commons categories (free-text search over
 * titles/tags). Each result must match a per-taxon relevance pattern, but
 * verify with a vision model before training.
 *
 * Usage (from scripts/):
 *   npx tsx openverse-download.ts --dry-run
 *   npx tsx openverse-download.ts --taxa nacreous,noctilucent
 *   npx tsx openverse-download.ts --credits
 *
 * Flags:
 *   --out <dir>            Output dir (default ../data/openverse)
 *   --taxa a,b             Only these taxa
 *   --max-per-taxon <n>    Cap kept files per taxon (default 300)
 *   --max-pages <n>        Result pages per query, 20 results each (default 12)
 *   --min-side <px>        Skip images whose short side is smaller (default 512)
 *   --no-pdm               Exclude Public Domain Mark results (see note below)
 *   --dry-run              Search and filter, download nothing
 *   --credits              Only regenerate CREDITS.md
 *
 * Rate limits: anonymous Openverse access is throttled (a small burst per minute
 * and a daily cap). The script waits ~3 s between API calls, records finished
 * (query, page) pairs in state.json, and stops cleanly if the daily cap is hit —
 * rerun later to continue. For higher limits, register a free Openverse API
 * application and set OPENVERSE_CLIENT_ID / OPENVERSE_CLIENT_SECRET.
 *
 * Note on "pdm": Openverse reports Flickr's Public Domain Mark, and possibly
 * US-government and "no known copyright restrictions" photos, as `pdm`. These
 * are recorded with tier "pdm" so they can be filtered out later if needed.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, promises as fs, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import taxonomy from "../data/taxonomy.json";

const API = "https://api.openverse.org/v1";
const UA = "SkySightDatasetBuilder/0.1 (cloud classification dataset; Node fetch)";

// ---------- what to search ----------

interface Target {
  /** Free-text queries sent to Openverse. */
  queries: string[];
  /** A result is kept only if its title/tags/description match this. */
  match: RegExp;
  /** …and do not match this. */
  exclude?: RegExp;
  /** Flickr accounts whose tagged photos are off-topic for this taxon. */
  excludeAuthors?: string[];
}

/** Shared noise: astronomy, fish, food, art prints, etc. */
const GLOBAL_EXCLUDE = /\b(ngc|nebula|galaxy|ic \d|messier|fish|silverside|recipe|painting|drawing|illustration|tattoo|lego)\b/i;

const TARGETS: Record<string, Target> = {
  nacreous: { queries: ["nacreous clouds", "polar stratospheric clouds", "mother of pearl clouds"], match: /nacreous|polar stratospheric|mother[- ]of[- ]pearl cloud/i },
  noctilucent: { queries: ["noctilucent clouds"], match: /noctilucent/i },
  flammagenitus: { queries: ["pyrocumulus", "pyrocumulonimbus", "flammagenitus"], match: /pyrocumul|flammagenitus/i },
  fluctus: { queries: ["kelvin-helmholtz clouds", "kelvin helmholtz cloud", "fluctus cloud"], match: /kelvin[- ]?helmholtz|fluctus/i },
  lacunosus: { queries: ["lacunosus", "altocumulus lacunosus", "cirrocumulus lacunosus"], match: /lacunosus/i, exclude: /atherinomorus|boletus|gonocephalus|neoxanthias/i },
  mamma: { queries: ["mammatus clouds", "mammatus", "mamma clouds"], match: /mammat|\bmamma\b/i },
  murus: { queries: ["wall cloud", "wallcloud"], match: /wall ?cloud/i },
  volutus: { queries: ["roll cloud", "volutus cloud", "morning glory cloud"], match: /\broll cloud|volutus|morning glory cloud/i },
  asperitas: { queries: ["asperitas", "undulatus asperatus"], match: /asperitas|asperatus/i },
  cavum: { queries: ["fallstreak hole", "hole punch cloud", "cavum cloud"], match: /fallstreak|hole[- ]?punch|\bcavum\b/i },
  uncinus: { queries: ["cirrus uncinus", "mares tails clouds"], match: /uncinus|mare'?s'? ?tails?/i },
  lenticularis: { queries: ["lenticular cloud", "altocumulus lenticularis", "lenticularis"], match: /lenticular/i },
  // "Pileus" was also a 2008 Keio University internet-umbrella project (newspaper clippings).
  pileus: { queries: ["pileus cloud", "pileus"], match: /pileus/i, exclude: /umbrella|paraguas|keio|mushroom|fungus|fungi/i, excludeAuthors: ["shokai"] },
  arcus: { queries: ["shelf cloud", "arcus cloud"], match: /shelf ?cloud|\barcus\b/i },
  tuba: { queries: ["funnel cloud"], match: /funnel cloud/i },
  // "Anvil" is also a Star Citizen spaceship maker (Valkyrie, Carrack, …).
  incus: { queries: ["anvil cloud", "cumulonimbus incus"], match: /anvil|\bincus\b/i, exclude: /valkyrie|carrack|microtech|star ?citizen|spaceship|hornet|gladiator|crucible|blacksmith|forge/i, excludeAuthors: ["instaSHINOBI"] },
  vertebratus: { queries: ["cirrus vertebratus", "vertebratus"], match: /vertebratus/i },
  velum: { queries: ["velum cloud"], match: /\bvelum\b/i },
  duplicatus: { queries: ["duplicatus cloud"], match: /duplicatus/i },
};

// ---------- taxonomy ----------

type Kind = "species" | "variety" | "feature" | "accessory" | "special";
const KIND_TABLES: [Kind, { id: string; applies_to_genera?: string[] }[]][] = [
  ["species", taxonomy.species],
  ["variety", taxonomy.varieties],
  ["feature", taxonomy.supplementary_features],
  ["accessory", taxonomy.accessory_clouds],
  ["special", taxonomy.special_clouds],
];
function lookup(taxon: string): { kind: Kind; genera: string[] } {
  for (const [kind, rows] of KIND_TABLES) {
    const row = rows.find((r) => r.id === taxon);
    if (row) return { kind, genera: row.applies_to_genera ?? [] };
  }
  throw new Error(`Unknown taxon "${taxon}" — not in data/taxonomy.json`);
}

// ---------- Openverse API ----------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
class DailyLimit extends Error {}

let token: string | null = null;
let lastCall = 0;
let gapMs = 3000;

async function authenticate(): Promise<void> {
  const id = process.env.OPENVERSE_CLIENT_ID;
  const secret = process.env.OPENVERSE_CLIENT_SECRET;
  if (!id || !secret) return;
  const res = await fetch(`${API}/auth_tokens/token/`, {
    method: "POST",
    headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: id, client_secret: secret }),
  });
  if (!res.ok) throw new Error(`Openverse auth failed: HTTP ${res.status}`);
  token = (await res.json()).access_token;
  gapMs = 1000;
  console.log("Using Openverse API credentials.");
}

interface OvImage {
  id: string;
  title: string | null;
  url: string;
  foreign_landing_url: string;
  creator: string | null;
  creator_url: string | null;
  license: string; // "by" | "cc0" | "pdm" (we only request these)
  license_version: string | null;
  license_url: string | null;
  source: string;
  width: number | null;
  height: number | null;
  filetype: string | null;
  tags: { name: string }[] | null;
  attribution: string | null;
}

async function search(q: string, page: number): Promise<{ results: OvImage[]; pageCount: number }> {
  const params = new URLSearchParams({ q, license: "by,cc0,pdm", source: "flickr", page_size: "20", page: String(page) });
  for (let attempt = 1; attempt <= 6; attempt++) {
    const wait = lastCall + gapMs - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall = Date.now();
    const res = await fetch(`${API}/images/?${params}`, {
      headers: { "User-Agent": UA, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    if (res.ok) {
      const j = await res.json();
      return { results: j.results ?? [], pageCount: j.page_count ?? 0 };
    }
    // Asking past the last page (anonymous access is capped) is not an error for us.
    if (res.status === 400 || res.status === 404) return { results: [], pageCount: 0 };
    if (res.status === 401 || res.status === 403) throw new Error(`Openverse refused the request (HTTP ${res.status}).`);
    if (res.status === 429) {
      const retry = Number(res.headers.get("retry-after")) || 60;
      if (retry > 900) throw new DailyLimit(`Openverse daily limit reached (retry in ~${Math.round(retry / 3600)}h).`);
      console.warn(`    (HTTP 429; waiting ${retry}s)`);
      await sleep(retry * 1000);
      continue;
    }
    await sleep(5000 * attempt);
  }
  throw new Error(`Openverse search kept failing for "${q}" page ${page}`);
}

// ---------- manifest (same schema as commons-download.ts, plus source fields) ----------

interface Label { kind: Kind; id: string; genus?: string }
type Tier = "pd" | "pdm" | "by";

interface ManifestRow {
  file: string;
  sha1: string;
  title: string;
  pageUrl: string;
  sourceUrl: string;
  width: number;
  height: number;
  savedWidth: number;
  savedHeight: number;
  license: string;
  licenseCode: string;
  licenseUrl: string;
  tier: Tier;
  author: string;
  credit: string;
  attributionRequired: boolean;
  labels: Label[];
  categories: string[]; // here: the search queries that matched
  downloadedAt: string;
  source: "openverse/flickr";
  openverseId: string;
}

function loadManifest(path: string): Map<string, ManifestRow> {
  const rows = new Map<string, ManifestRow>();
  if (!existsSync(path)) return rows;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const r = JSON.parse(line) as ManifestRow;
    rows.set(r.openverseId, r);
  }
  return rows;
}

async function writeCredits(outDir: string, rows: Map<string, ManifestRow>): Promise<void> {
  const esc = (s: string) => s.replace(/\|/g, "\\|");
  const sorted = [...rows.values()].sort((a, b) => a.author.localeCompare(b.author) || a.title.localeCompare(b.title));
  const lines = [
    "# Image credits",
    "",
    "Photos from Flickr, found via Openverse, used under the licenses listed. Files may have been resized.",
    "",
    "| Title | Author | License | Source |",
    "|---|---|---|---|",
    ...sorted.map((r) => {
      const lic = r.licenseUrl ? `[${esc(r.license)}](${r.licenseUrl})` : esc(r.license);
      return `| ${esc(r.title)} | ${esc(r.author)} | ${lic} | [Flickr](${r.pageUrl}) |`;
    }),
    "",
  ];
  await fs.writeFile(join(outDir, "CREDITS.md"), lines.join("\n"));
  console.log(`Wrote CREDITS.md (${sorted.length} files).`);
}

// ---------- helpers ----------

function imageSize(b: Buffer): { w: number; h: number } | null {
  if (b[0] === 0x89 && b.toString("ascii", 1, 4) === "PNG") return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}

async function download(url: string): Promise<Buffer> {
  for (let attempt = 1; attempt <= 5; attempt++) {
    const res = await fetch(url, { headers: { "User-Agent": UA }, redirect: "follow" });
    if (res.ok) return Buffer.from(await res.arrayBuffer());
    if (res.status === 404 || res.status === 410) throw new Error(`HTTP ${res.status} (photo removed?)`);
    await sleep(5000 * attempt);
  }
  throw new Error("download kept failing");
}

const licenseLabel = (img: OvImage): string =>
  img.license === "cc0" ? "CC0 1.0" : img.license === "pdm" ? "Public Domain Mark 1.0" : `CC BY ${img.license_version ?? ""}`.trim();

// ---------- main ----------

interface Args { out: string; taxa: string[] | null; maxPerTaxon: number; maxPages: number; minSide: number; pdm: boolean; dryRun: boolean; creditsOnly: boolean }

function parseArgs(argv: string[]): Args {
  const a: Args = { out: resolve("..", "data", "openverse"), taxa: null, maxPerTaxon: 300, maxPages: 12, minSide: 512, pdm: true, dryRun: false, creditsOnly: false };
  for (let i = 0; i < argv.length; i++) {
    const f = argv[i];
    if (f === "--out") a.out = resolve(argv[++i]);
    else if (f === "--taxa") a.taxa = argv[++i].split(",").map((s) => s.trim());
    else if (f === "--max-per-taxon") a.maxPerTaxon = Number(argv[++i]);
    else if (f === "--max-pages") a.maxPages = Number(argv[++i]);
    else if (f === "--min-side") a.minSide = Number(argv[++i]);
    else if (f === "--no-pdm") a.pdm = false;
    else if (f === "--dry-run") a.dryRun = true;
    else if (f === "--credits") a.creditsOnly = true;
    else throw new Error(`Unknown flag ${f}`);
  }
  return a;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const imgDir = join(args.out, "images");
  const manifestPath = join(args.out, "manifest.jsonl");
  const statePath = join(args.out, "state.json");
  if (!args.dryRun) mkdirSync(imgDir, { recursive: true });
  const manifest = loadManifest(manifestPath);
  if (args.creditsOnly) return writeCredits(args.out, manifest);

  // Finished (query, page) pairs, so reruns after a rate-limit stop don't repeat work.
  const done: Record<string, number[]> = !args.dryRun && existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : {};
  const saveState = () => (args.dryRun ? Promise.resolve() : fs.writeFile(statePath, JSON.stringify(done, null, 2)));

  await authenticate();
  const taxa = args.taxa ?? Object.keys(TARGETS);
  for (const t of taxa) if (!TARGETS[t]) throw new Error(`No targets configured for "${t}"`);

  const genusNames = taxonomy.genera.map((g) => g.id);
  const summary: Record<string, { kept: number; dup: number; irrelevant: number; small: number; pdmSkipped: number; failed: number }> = {};

  try {
    for (const taxon of taxa) {
      const { kind, genera } = lookup(taxon);
      const target = TARGETS[taxon];
      const s = (summary[taxon] = { kept: 0, dup: 0, irrelevant: 0, small: 0, pdmSkipped: 0, failed: 0 });
      const already = [...manifest.values()].filter((r) => r.labels.some((l) => l.id === taxon)).length;
      console.log(`\n== ${taxon} (${kind})${already ? ` — ${already} already downloaded` : ""}`);
      let keptTotal = already;

      for (const q of target.queries) {
        if (keptTotal >= args.maxPerTaxon) break;
        for (let page = 1; page <= args.maxPages && keptTotal < args.maxPerTaxon; page++) {
          if (done[q]?.includes(page)) continue;
          const { results, pageCount } = await search(q, page);
          let pageComplete = true;
          for (const img of results) {
            if (keptTotal >= args.maxPerTaxon) { pageComplete = false; break; }
            const text = [img.title ?? "", ...(img.tags ?? []).map((t) => t.name)].join(" | ");
            if (!target.match.test(text) || target.exclude?.test(text) || GLOBAL_EXCLUDE.test(text)) { s.irrelevant++; continue; }
            if (img.creator && target.excludeAuthors?.includes(img.creator)) { s.irrelevant++; continue; }
            if (img.license === "pdm" && !args.pdm) { s.pdmSkipped++; continue; }
            if (img.width && img.height && Math.min(img.width, img.height) < args.minSide) { s.small++; continue; }

            // Genus from the text, only if exactly one valid genus is mentioned.
            const mentioned = genusNames.filter((g) => new RegExp(`\\b${g}\\b`, "i").test(text) && (genera.length === 0 || genera.includes(g)));
            const label: Label = { kind, id: taxon, ...(mentioned.length === 1 ? { genus: mentioned[0] } : {}) };

            const existing = manifest.get(img.id);
            if (existing) {
              if (!existing.labels.some((l) => l.id === label.id)) {
                existing.labels.push(label);
                if (!args.dryRun) await fs.appendFile(manifestPath, JSON.stringify(existing) + "\n");
              }
              s.dup++;
              continue;
            }
            s.kept++;
            keptTotal++;
            if (args.dryRun) {
              manifest.set(img.id, { openverseId: img.id, labels: [label] } as ManifestRow); // dedupe within the dry run
              continue;
            }

            let bytes: Buffer;
            try {
              bytes = await download(img.url);
            } catch (e) {
              s.failed++; s.kept--; keptTotal--;
              continue;
            }
            const size = imageSize(bytes);
            if (!size) { s.failed++; s.kept--; keptTotal--; continue; } // not a JPEG/PNG (e.g. an HTML error page)
            if (Math.min(size.w, size.h) < args.minSide) { s.small++; s.kept--; keptTotal--; continue; }
            const sha1 = createHash("sha1").update(bytes).digest("hex");
            const ext = bytes[0] === 0x89 ? "png" : "jpg";
            const file = `images/${sha1.slice(0, 16)}.${ext}`;
            await fs.writeFile(join(args.out, file), bytes);
            const row: ManifestRow = {
              file, sha1, title: img.title ?? "(untitled)", pageUrl: img.foreign_landing_url, sourceUrl: img.url,
              width: img.width ?? size.w, height: img.height ?? size.h, savedWidth: size.w, savedHeight: size.h,
              license: licenseLabel(img), licenseCode: img.license, licenseUrl: img.license_url ?? "",
              tier: img.license === "cc0" ? "pd" : img.license === "pdm" ? "pdm" : "by",
              author: img.creator ?? "Unknown author", credit: img.attribution ?? "", attributionRequired: img.license === "by",
              labels: [label], categories: [q], downloadedAt: new Date().toISOString(),
              source: "openverse/flickr", openverseId: img.id,
            };
            manifest.set(img.id, row);
            await fs.appendFile(manifestPath, JSON.stringify(row) + "\n");
            await sleep(700); // gentle on Flickr's image CDN
          }
          // Only mark the page finished if every result on it was looked at (not cut off by the cap).
          if (pageComplete) {
            (done[q] ??= []).push(page);
            await saveState();
          }
          if (results.length === 0 || page >= pageCount) break;
        }
      }
      console.log(`  → ${taxon}: ${s.kept} new, ${s.dup} dup, ${s.irrelevant} off-topic, ${s.small} too small${s.pdmSkipped ? `, ${s.pdmSkipped} pdm skipped` : ""}${s.failed ? `, ${s.failed} failed` : ""}`);
    }
  } catch (e) {
    if (e instanceof DailyLimit) {
      console.log(`\n${e.message} Progress is saved; rerun the same command later to continue.`);
    } else throw e;
  }

  console.log("\nSummary (new files per taxon):");
  for (const [t, s] of Object.entries(summary)) console.log(`  ${t.padEnd(15)} ${String(s.kept).padStart(4)} new  ${String(s.irrelevant).padStart(4)} off-topic`);
  if (args.dryRun) console.log("\nDry run — nothing downloaded.");
  else await writeCredits(args.out, manifest);
}

main().catch((e) => {
  console.error("openverse-download failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
