/**
 * Download permissively licensed cloud photos from Wikimedia Commons for the
 * rarer WMO taxa, with full attribution records.
 *
 * Only files whose machine-readable license is CC0, public domain, or CC BY
 * (attribution only — no ShareAlike, NonCommercial, or NoDerivatives) are kept.
 * Every kept file gets a manifest row with author, license, and source URL so a
 * credits page can be generated and any image can be traced or removed later.
 *
 * Labels are WEAK: they come from the Commons category the file sits in. Verify
 * them (e.g. with a vision model) before training on them.
 *
 * Usage (from scripts/):
 *   npx tsx commons-download.ts --dry-run                 # counts only, nothing written
 *   npx tsx commons-download.ts                           # download everything configured
 *   npx tsx commons-download.ts --taxa asperitas,cavum --max-per-taxon 50
 *   npx tsx commons-download.ts --credits                 # (re)write CREDITS.md from the manifest
 *
 * Flags:
 *   --out <dir>              Output dir (default ../data/commons)
 *   --taxa a,b               Only these taxa (ids from SOURCES below)
 *   --max-per-taxon <n>      Cap kept files per taxon (default 400)
 *   --width <px>             Download a thumbnail this wide, not the original (default 1920; Commons serves standard widths)
 *   --min-side <px>          Skip images whose short side is smaller (default 512)
 *   --depth <n>              Subcategory recursion depth (default 2)
 *   --allow-no-known-restrictions   Also keep Flickr "no known copyright restrictions" files
 *   --dry-run                List and classify, download nothing
 *   --credits                Only regenerate CREDITS.md
 *
 * Resumable: files already in the manifest are skipped. Polite to Commons:
 * ~1 API request/second, backs off on 429/maxlag, sequential image downloads.
 */
import { existsSync, mkdirSync, promises as fs, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import taxonomy from "../data/taxonomy.json";

const API = "https://commons.wikimedia.org/w/api.php";
const UA = "SkySightDatasetBuilder/0.1 (cloud classification dataset; Node fetch)";

// ---------- what to fetch ----------

interface Source {
  /** Commons category, without the "Category:" prefix. */
  cat: string;
  /** Genus implied by the category, if any (validated against taxonomy.json). */
  genus?: string;
}

/**
 * Taxon id (from data/taxonomy.json) → categories found by the Commons survey.
 * Noise matches (snails, insects, "Cloud forests", "Videos of …") are left out.
 * Categories marked UNVERIFIED were not confirmed to exist; missing ones are
 * reported and skipped.
 */
const SOURCES: Record<string, Source[]> = {
  // species
  uncinus: [{ cat: "Cirrus uncinus clouds", genus: "cirrus" }],
  spissatus: [{ cat: "Cirrus spissatus clouds", genus: "cirrus" }],
  castellanus: [
    { cat: "Stratocumulus castellanus clouds", genus: "stratocumulus" },
    { cat: "Altocumulus castellanus clouds", genus: "altocumulus" },
    { cat: "Cirrus castellanus clouds", genus: "cirrus" },
    { cat: "Cirrocumulus castellanus clouds", genus: "cirrocumulus" },
  ],
  floccus: [
    { cat: "Altocumulus floccus clouds", genus: "altocumulus" },
    { cat: "Cirrocumulus floccus clouds", genus: "cirrocumulus" },
    { cat: "Cirrus floccus clouds", genus: "cirrus" },
    // Sc floccus is valid in the 2017 WMO atlas but not in taxonomy.json →
    // kept with the genus dropped (see validation below).
    { cat: "Stratocumulus floccus clouds", genus: "stratocumulus" },
  ],
  lenticularis: [
    { cat: "Altocumulus lenticularis clouds", genus: "altocumulus" },
    { cat: "Stratocumulus lenticularis clouds", genus: "stratocumulus" },
    { cat: "Cirrocumulus lenticularis clouds", genus: "cirrocumulus" },
    { cat: "Lenticular clouds" },
  ],
  calvus: [{ cat: "Cumulonimbus calvus", genus: "cumulonimbus" }],
  capillatus: [{ cat: "Cumulonimbus capillatus", genus: "cumulonimbus" }],
  volutus: [
    { cat: "Volutus" },
    { cat: "Stratocumulus volutus clouds", genus: "stratocumulus" },
    { cat: "Morning glory cloud" },
  ],
  // varieties
  vertebratus: [{ cat: "Vertebratus cloud varieties" }],
  lacunosus: [
    { cat: "Lacunosus cloud varieties" },
    { cat: "Altocumulus lacunosus clouds", genus: "altocumulus" },
    { cat: "Cirrocumulus lacunosus clouds", genus: "cirrocumulus" },
  ],
  duplicatus: [{ cat: "Duplicatus cloud varieties" }],
  // supplementary features
  incus: [{ cat: "Cumulonimbus incus", genus: "cumulonimbus" }],
  mamma: [{ cat: "Mammatus clouds" }],
  arcus: [{ cat: "Arcus clouds" }, { cat: "Shelf clouds" }],
  tuba: [{ cat: "Funnel clouds" }],
  asperitas: [{ cat: "Asperitas clouds" }],
  fluctus: [{ cat: "Fluctus clouds" }],
  cavum: [{ cat: "Cavum (meteorology)" }],
  cauda: [{ cat: "Cauda (meteorology)" }],
  murus: [{ cat: "Wall clouds" }], // UNVERIFIED
  // accessory clouds
  pileus: [{ cat: "Pileus clouds" }],
  velum: [{ cat: "Velum clouds" }],
  // special clouds
  flammagenitus: [
    { cat: "Flammagenitus clouds" },
    { cat: "Wildfire related Flammagenitus clouds" },
    { cat: "Pyrocumulus clouds" }, // UNVERIFIED
  ],
  nacreous: [{ cat: "Polar stratospheric clouds" }],
  noctilucent: [{ cat: "Noctilucent clouds" }],
};

/** Subcategories with these words are never followed (not photos of the cloud). */
const SKIP_SUBCAT = /video|symbol|diagram|drawing|illustration|map|animation|animated|painting|art\b|stamp|logo|svg/i;

// ---------- taxonomy helpers ----------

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

// ---------- license policy ----------

type Tier = "pd" | "by" | "pd-uncertain";

/**
 * Classify from extmetadata. `License` is the machine code (e.g. "cc-by-4.0",
 * "cc0", "pd", "cc-by-sa-3.0"); `LicenseShortName` is the human label.
 * Returns null for anything not attribution-only or more permissive.
 */
function classifyLicense(code: string, short: string, allowNkcr: boolean): Tier | null {
  const c = code.toLowerCase().trim();
  const s = short.toLowerCase().trim();
  const both = `${c} ${s}`;
  if (/\b(sa|nc|nd)\b|-sa-|-nc-|-nd-|share|gfdl|fal\b|free art|copyleft/.test(both)) return null;
  if (c === "cc0" || c.startsWith("cc-zero") || s === "cc0") return "pd";
  if (c === "pd" || c.startsWith("pd-") || c.startsWith("cc-pd") || s === "public domain") return "pd";
  if (/^cc-by-\d(\.\d)?(-[a-z]{2,3})?$/.test(c)) return "by";
  if (c === "attribution" || s === "attribution") return "by";
  if (s === "no restrictions" || c.includes("no known copyright")) return allowNkcr ? "pd-uncertain" : null;
  return null;
}

const stripHtml = (h: string): string =>
  h.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

// ---------- Commons API ----------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let lastCall = 0;

async function api(params: Record<string, string>): Promise<any> {
  const url = API + "?" + new URLSearchParams({ format: "json", formatversion: "2", maxlag: "5", ...params });
  for (let attempt = 1; attempt <= 8; attempt++) {
    const wait = lastCall + 1100 - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall = Date.now();
    const res = await fetch(url, { headers: { "User-Agent": UA, "Api-User-Agent": UA } });
    if (res.ok) {
      const j = await res.json();
      if (j.error?.code === "maxlag") { await sleep(5000 * attempt); continue; }
      if (j.error) throw new Error(`Commons API error: ${j.error.code} ${j.error.info}`);
      return j;
    }
    const retry = Number(res.headers.get("retry-after")) || 20 * attempt;
    console.warn(`    (HTTP ${res.status}; backing off ${retry}s)`);
    await sleep(retry * 1000);
  }
  throw new Error("Commons API kept refusing: " + url);
}

async function categoryExists(cat: string): Promise<{ files: number; subcats: number } | null> {
  const j = await api({ action: "query", prop: "categoryinfo", titles: `Category:${cat}` });
  const p = j.query?.pages?.[0];
  if (!p || p.missing) return null;
  return { files: p.categoryinfo?.files ?? 0, subcats: p.categoryinfo?.subcats ?? 0 };
}

async function subcats(cat: string): Promise<string[]> {
  const out: string[] = [];
  let cont: Record<string, string> = {};
  do {
    const j = await api({ action: "query", list: "categorymembers", cmtitle: `Category:${cat}`, cmtype: "subcat", cmlimit: "500", ...cont });
    for (const m of j.query?.categorymembers ?? []) out.push(String(m.title).replace(/^Category:/, ""));
    cont = j.continue ?? {};
  } while (Object.keys(cont).length);
  return out;
}

interface FileInfo {
  title: string;
  pageUrl: string;
  url: string; // download URL (thumbnail if larger than --width)
  originalUrl: string;
  width: number;
  height: number;
  /** Size of the file actually downloaded (Commons snaps thumbnails to standard widths). */
  savedWidth: number;
  savedHeight: number;
  mime: string;
  sha1: string;
  licenseCode: string;
  licenseShort: string;
  licenseUrl: string;
  artist: string;
  credit: string;
  attributionRequired: boolean;
}

async function* filesIn(cat: string, width: number): AsyncGenerator<FileInfo> {
  let cont: Record<string, string> = {};
  do {
    const j = await api({
      action: "query", generator: "categorymembers", gcmtitle: `Category:${cat}`, gcmtype: "file", gcmlimit: "50",
      prop: "imageinfo", iiprop: "url|size|mime|sha1|extmetadata", iiurlwidth: String(width),
      iiextmetadatafilter: "License|LicenseShortName|LicenseUrl|Artist|Credit|AttributionRequired",
      ...cont,
    });
    for (const p of j.query?.pages ?? []) {
      const ii = p.imageinfo?.[0];
      if (!ii) continue;
      const m = ii.extmetadata ?? {};
      const v = (k: string) => String(m[k]?.value ?? "");
      const clean = (u: string) => u.split("?")[0]; // drop utm_* tracking params
      const useThumb = ii.thumburl && ii.thumbwidth && ii.thumbwidth < ii.width;
      yield {
        title: p.title,
        pageUrl: clean(ii.descriptionurl ?? `https://commons.wikimedia.org/wiki/${encodeURIComponent(p.title)}`),
        url: clean(useThumb ? ii.thumburl : ii.url),
        originalUrl: clean(ii.url),
        width: ii.width,
        height: ii.height,
        savedWidth: useThumb ? ii.thumbwidth : ii.width,
        savedHeight: useThumb ? ii.thumbheight : ii.height,
        mime: ii.mime,
        sha1: ii.sha1,
        licenseCode: v("License"),
        licenseShort: v("LicenseShortName"),
        licenseUrl: v("LicenseUrl"),
        artist: stripHtml(v("Artist")) || "Unknown author",
        credit: stripHtml(v("Credit")),
        attributionRequired: v("AttributionRequired") !== "false",
      };
    }
    cont = j.continue ?? {};
  } while (Object.keys(cont).length);
}

// ---------- manifest ----------

interface Label { kind: Kind; id: string; genus?: string }

interface ManifestRow {
  file: string; // path relative to the output dir
  sha1: string;
  title: string;
  pageUrl: string;
  sourceUrl: string;
  width: number;
  height: number;
  savedWidth: number;
  savedHeight: number;
  license: string; // human label, e.g. "CC BY 4.0"
  licenseCode: string;
  licenseUrl: string;
  tier: Tier;
  author: string;
  credit: string;
  attributionRequired: boolean;
  labels: Label[]; // weak labels from Commons categories
  categories: string[];
  downloadedAt: string;
}

function loadManifest(path: string): Map<string, ManifestRow> {
  const rows = new Map<string, ManifestRow>();
  if (!existsSync(path)) return rows;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const r = JSON.parse(line) as ManifestRow;
    rows.set(r.title, r); // later lines (label merges) win
  }
  return rows;
}

async function writeCredits(outDir: string, rows: Map<string, ManifestRow>): Promise<void> {
  const sorted = [...rows.values()].sort((a, b) => a.title.localeCompare(b.title));
  const lines = [
    "# Image credits",
    "",
    "Photos from Wikimedia Commons, used under the licenses listed. Files may have been resized.",
    "",
    "| File | Author | License | Source |",
    "|---|---|---|---|",
    ...sorted.map((r) => {
      const esc = (s: string) => s.replace(/\|/g, "\\|");
      const lic = r.licenseUrl ? `[${esc(r.license)}](${r.licenseUrl})` : esc(r.license);
      return `| ${esc(r.title.replace(/^File:/, ""))} | ${esc(r.author)} | ${lic} | [Commons](${r.pageUrl}) |`;
    }),
    "",
  ];
  await fs.writeFile(join(outDir, "CREDITS.md"), lines.join("\n"));
  console.log(`Wrote CREDITS.md (${sorted.length} files).`);
}

// ---------- main ----------

interface Args {
  out: string; taxa: string[] | null; maxPerTaxon: number; width: number; minSide: number;
  depth: number; allowNkcr: boolean; dryRun: boolean; creditsOnly: boolean;
}

function parseArgs(argv: string[]): Args {
  const a: Args = { out: resolve("..", "data", "commons"), taxa: null, maxPerTaxon: 400, width: 1920, minSide: 512, depth: 2, allowNkcr: false, dryRun: false, creditsOnly: false };
  for (let i = 0; i < argv.length; i++) {
    const f = argv[i];
    if (f === "--out") a.out = resolve(argv[++i]);
    else if (f === "--taxa") a.taxa = argv[++i].split(",").map((s) => s.trim());
    else if (f === "--max-per-taxon") a.maxPerTaxon = Number(argv[++i]);
    else if (f === "--width") a.width = Number(argv[++i]);
    else if (f === "--min-side") a.minSide = Number(argv[++i]);
    else if (f === "--depth") a.depth = Number(argv[++i]);
    else if (f === "--allow-no-known-restrictions") a.allowNkcr = true;
    else if (f === "--dry-run") a.dryRun = true;
    else if (f === "--credits") a.creditsOnly = true;
    else throw new Error(`Unknown flag ${f}`);
  }
  return a;
}

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/** Read the real pixel size from JPEG/PNG bytes (the CDN may serve a different size than requested). */
function imageSize(b: Buffer): { w: number; h: number } | null {
  if (b[0] === 0x89 && b.toString("ascii", 1, 4) === "PNG") return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
      }
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}

/**
 * Pause between image downloads. upload.wikimedia.org rate-limits anonymous
 * clients hard: at 2 s per file the earlier run ended up in a loop of 429s with
 * "retry-after: 1", retrying every second. So the pause starts at 5 s, grows each
 * time we're throttled, and every 429 waits at least a minute (longer on repeats).
 */
const BASE_PACE_MS = 5000;
let downloadPaceMs = BASE_PACE_MS;
const MAX_PACE_MS = 30000;

async function download(url: string): Promise<Buffer> {
  for (let attempt = 1; attempt <= 8; attempt++) {
    const res = await fetch(url, { headers: { "User-Agent": UA } });
    if (res.ok) return Buffer.from(await res.arrayBuffer());
    if (res.status === 404) throw new Error("404");
    const retryAfter = Number(res.headers.get("retry-after")) || 0;
    const wait = Math.max(retryAfter, 60 * attempt);
    if (res.status === 429) downloadPaceMs = Math.min(Math.round(downloadPaceMs * 1.5), MAX_PACE_MS);
    console.warn(`    (download HTTP ${res.status}; backing off ${wait}s, pace now ${downloadPaceMs / 1000}s/file)`);
    await sleep(wait * 1000);
  }
  throw new Error("download kept failing: " + url);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const imgDir = join(args.out, "images");
  const manifestPath = join(args.out, "manifest.jsonl");
  if (!args.dryRun) mkdirSync(imgDir, { recursive: true });
  const manifest = loadManifest(manifestPath);

  if (args.creditsOnly) return writeCredits(args.out, manifest);

  const taxa = args.taxa ?? Object.keys(SOURCES);
  for (const t of taxa) if (!SOURCES[t]) throw new Error(`No sources configured for "${t}"`);

  const summary: Record<string, Record<string, number>> = {};

  for (const taxon of taxa) {
    const { kind, genera } = lookup(taxon);
    const s = (summary[taxon] = { seen: 0, kept: 0, already: 0, license: 0, small: 0, format: 0, missingCats: 0 });
    console.log(`\n== ${taxon} (${kind})`);

    // Expand each configured category into itself + relevant subcategories.
    const queue: { cat: string; genus?: string; depth: number }[] = [];
    for (const src of SOURCES[taxon]) {
      const info = await categoryExists(src.cat);
      if (!info) { console.log(`  ! Category:${src.cat} does not exist — skipped`); s.missingCats++; continue; }
      queue.push({ cat: src.cat, genus: src.genus, depth: 0 });
    }
    const visited = new Set<string>();
    const keptThisTaxon = new Set<string>();

    while (queue.length && keptThisTaxon.size < args.maxPerTaxon) {
      const { cat, genus, depth } = queue.shift()!;
      if (visited.has(cat)) continue;
      visited.add(cat);

      // Genus must be valid for this taxon in taxonomy.json, else drop it (keep the taxon label).
      const validGenus = genus && (genera.length === 0 || genera.includes(genus)) ? genus : undefined;
      if (genus && !validGenus) console.log(`  · ${cat}: genus "${genus}" not valid for ${taxon} in taxonomy.json — labelling taxon only`);
      const label: Label = { kind, id: taxon, ...(validGenus ? { genus: validGenus } : {}) };

      if (depth < args.depth) {
        const stem = cat.toLowerCase().replace(/ clouds?$| \(meteorology\)$| cloud varieties$/, "");
        for (const sub of await subcats(cat)) {
          if (SKIP_SUBCAT.test(sub)) continue;
          if (!sub.toLowerCase().includes(stem)) continue; // stay on-topic
          queue.push({ cat: sub, genus, depth: depth + 1 });
        }
      }

      let catKept = 0;
      for await (const f of filesIn(cat, args.width)) {
        if (keptThisTaxon.size >= args.maxPerTaxon) break;
        s.seen++;
        const ext = EXT[f.mime];
        if (!ext) { s.format++; continue; }
        if (Math.min(f.width, f.height) < args.minSide) { s.small++; continue; }
        const tier = classifyLicense(f.licenseCode, f.licenseShort, args.allowNkcr);
        if (!tier) { s.license++; continue; }

        const existing = manifest.get(f.title);
        if (existing) {
          // Same file reached via another category/taxon: merge labels, don't re-download.
          const has = existing.labels.some((l) => l.id === label.id && l.genus === label.genus);
          if (!has || !existing.categories.includes(cat)) {
            if (!has) existing.labels.push(label);
            if (!existing.categories.includes(cat)) existing.categories.push(cat);
            if (!args.dryRun) await fs.appendFile(manifestPath, JSON.stringify(existing) + "\n");
          }
          keptThisTaxon.add(f.title);
          s.already++;
          continue;
        }

        keptThisTaxon.add(f.title);
        s.kept++;
        catKept++;
        if (args.dryRun) continue;

        const file = `images/${f.sha1.slice(0, 16)}.${ext}`;
        let bytes: Buffer;
        // The manifest in memory can be stale (e.g. another run wrote files since we
        // loaded it); if the content-addressed file is already on disk, reuse it.
        const onDisk = join(args.out, file);
        const reused = !args.dryRun && existsSync(onDisk);
        try {
          bytes = reused ? readFileSync(onDisk) : await download(f.url);
        } catch (e) {
          console.log(`  ! ${f.title}: ${(e as Error).message}`);
          keptThisTaxon.delete(f.title);
          s.kept--;
          continue;
        }
        await fs.writeFile(join(args.out, file), bytes);
        const real = imageSize(bytes);
        if (real) { f.savedWidth = real.w; f.savedHeight = real.h; }
        const row: ManifestRow = {
          file, sha1: f.sha1, title: f.title, pageUrl: f.pageUrl, sourceUrl: f.originalUrl,
          width: f.width, height: f.height, savedWidth: f.savedWidth, savedHeight: f.savedHeight,
          license: f.licenseShort || f.licenseCode, licenseCode: f.licenseCode, licenseUrl: f.licenseUrl,
          tier, author: f.artist, credit: f.credit, attributionRequired: f.attributionRequired,
          labels: [label], categories: [cat], downloadedAt: new Date().toISOString(),
        };
        manifest.set(f.title, row);
        await fs.appendFile(manifestPath, JSON.stringify(row) + "\n");
        // Byte-level sanity: make sure we didn't save an HTML error page.
        if (bytes.length < 2000) console.log(`  ? ${f.title}: suspiciously small (${bytes.length} B)`);
        if (!reused) {
          // Ease back toward the base pace after each success, so one bad patch
          // of throttling doesn't leave the whole run stuck at the slowest pace.
          downloadPaceMs = Math.max(BASE_PACE_MS, Math.round(downloadPaceMs * 0.9));
          await sleep(downloadPaceMs); // see downloadPaceMs
        }
      }
      if (catKept) console.log(`  + ${cat}: ${catKept} new`);
    }
    console.log(`  → ${taxon}: ${s.kept} new, ${s.already} already had, skipped ${s.license} for license, ${s.small} too small, ${s.format} non-image`);
  }

  console.log("\nSummary (new files per taxon):");
  for (const [t, s] of Object.entries(summary)) console.log(`  ${t.padEnd(16)} ${String(s.kept).padStart(4)} new  ${String(s.already).padStart(4)} dup  ${String(s.license).padStart(4)} non-permissive`);
  if (args.dryRun) console.log("\nDry run — nothing downloaded.");
  else await writeCredits(args.out, manifest);
}

main().catch((e) => {
  console.error("commons-download failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
