/**
 * One-time backup migration: single-guess sightings → multi-variant scenes.
 *
 * Reads a Sky Sight backup zip, re-analyzes every sighting's photos through the
 * NEW bounding-box / multi-variant pipeline (the same prompt + parser the app
 * uses), and rewrites each old single-guess sighting as one-sighting-per-variant
 * with stored boxes and ranked guesses. Original timestamps and location are
 * preserved. The input zip is never modified — a new `*-migrated.zip` is written.
 *
 * This lives OUTSIDE the app on purpose (the app ships no migration UI). Run it
 * on a copy of your exported backup, then import the migrated zip in the app.
 *
 * Usage (from the repo root):
 *   cd scripts && npm install && cd ..
 *   export OPENROUTER_API_KEY=sk-or-...        # or EXPO_PUBLIC_OPENROUTER_API_KEY
 *   # Preview the first 2 sightings without writing anything or spending much:
 *   npx tsx scripts/migrate-backup.ts path/to/sky-sight-backup.zip
 *   # Full run — re-analyzes the whole collection and writes the migrated zip:
 *   npx tsx scripts/migrate-backup.ts path/to/sky-sight-backup.zip --apply
 *
 * Flags:
 *   --apply           Analyze ALL sightings and write the output zip. Without
 *                     it, only a small preview runs and nothing is written.
 *   --out <path>      Output zip path (default: <input>-migrated.zip).
 *   --limit <n>       Cap the number of sightings processed.
 *   --model <id>      Override the model (default: env or google/gemini-3.5-flash).
 */
import Database from "better-sqlite3";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import JSZip from "jszip";
import OpenAI from "openai";
import {
  buildClusters,
  extractShapeResemblance,
  parseJsonObject,
} from "../src/classification/parse";
import { buildSystemPrompt } from "../src/classification/prompts";
import type { Candidate, VariantCluster } from "../src/classification/types";
import { observationToTaxa } from "../src/taxonomy";

const BACKUP_FORMAT_VERSION = 2;
const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
const MAX_TOKENS = 6144;
const MAX_ATTEMPTS = 3;
const PREVIEW_COUNT = 2;

interface Args {
  input: string;
  out: string;
  apply: boolean;
  limit: number | null;
  model: string;
}

function parseArgs(argv: string[]): Args {
  const positional: string[] = [];
  let apply = false;
  let out: string | null = null;
  let limit: number | null = null;
  let model =
    process.env.EXPO_PUBLIC_OPENROUTER_MODEL ?? "google/gemini-3.5-flash";
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--apply") apply = true;
    else if (a === "--out") out = argv[++i];
    else if (a === "--limit") limit = Number(argv[++i]);
    else if (a === "--model") model = argv[++i];
    else positional.push(a);
  }
  if (positional.length === 0) {
    throw new Error(
      "Usage: tsx scripts/migrate-backup.ts <backup.zip> [--apply] [--out <zip>] [--limit n] [--model id]"
    );
  }
  const input = resolve(positional[0]);
  return {
    input,
    out: out ? resolve(out) : defaultOut(input),
    apply,
    limit,
    model,
  };
}

const defaultOut = (input: string): string =>
  join(dirname(input), basename(input).replace(/\.zip$/i, "") + "-migrated.zip");

/** A row read from the backup's `sightings` table. */
interface SightingRow {
  id: string;
  created_at: number;
  observed_at: number | null;
  photo_uri: string | null;
  genus: string;
  species: string;
  varieties: string;
  features: string;
  accessories: string;
  confidence: number;
  reasoning: string | null;
  candidates: string | null;
  model_version: string | null;
  latitude: number | null;
  longitude: number | null;
}

/** file:// path the app stores; only the basename survives restore-rehoming. */
const photoPath = (name: string): string => `file:///data/photos/${name}`;

const newId = (counter: number): string =>
  `mig-${Date.now().toString(36)}-${counter.toString(36)}`;

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const apiKey =
    process.env.OPENROUTER_API_KEY ?? process.env.EXPO_PUBLIC_OPENROUTER_API_KEY;
  if (!apiKey) {
    throw new Error(
      "Set OPENROUTER_API_KEY (or EXPO_PUBLIC_OPENROUTER_API_KEY) in the environment."
    );
  }

  console.log(`Reading backup: ${args.input}`);
  const zipBytes = await fs.readFile(args.input);
  const zip = await JSZip.loadAsync(zipBytes);

  const manifestEntry = zip.file("manifest.json");
  if (!manifestEntry) throw new Error("Not a Sky Sight backup: manifest.json missing.");
  const manifest = JSON.parse(await manifestEntry.async("string"));
  if (manifest.app !== "sky-sight") throw new Error("This zip is not a Sky Sight backup.");

  const dbEntry = zip.file("skysight.db");
  if (!dbEntry) throw new Error("Backup is missing the database snapshot.");
  const dbBytes = await dbEntry.async("nodebuffer");

  // Read original photos by basename.
  const inputPhotos = new Map<string, Buffer>();
  const photosFolder = zip.folder("photos");
  if (photosFolder) {
    const entries: { name: string; entry: JSZip.JSZipObject }[] = [];
    photosFolder.forEach((rel, entry) => {
      if (!entry.dir) entries.push({ name: basename(rel), entry });
    });
    for (const { name, entry } of entries) {
      inputPhotos.set(name, await entry.async("nodebuffer"));
    }
  }
  console.log(`Loaded ${inputPhotos.size} photo(s) from the archive.`);

  // Work on a temp copy of the DB.
  const tmpDb = join(tmpdir(), `skysight-migrate-${Date.now()}.db`);
  await fs.writeFile(tmpDb, dbBytes);
  const db = new Database(tmpDb);
  db.pragma("foreign_keys = ON");
  upgradeSchema(db);

  const rows = db.prepare("SELECT * FROM sightings ORDER BY created_at ASC").all() as SightingRow[];
  const total = args.limit ? Math.min(args.limit, rows.length) : rows.length;
  const willProcess = args.apply ? total : Math.min(PREVIEW_COUNT, total);
  console.log(
    `\n${rows.length} sighting(s) in backup. ${
      args.apply
        ? `Re-analyzing ${total}.`
        : `PREVIEW mode — analyzing ${willProcess}, writing nothing. Pass --apply for the real run.`
    }\n`
  );

  const client = new OpenAI({
    apiKey,
    baseURL: OPENROUTER_BASE_URL,
    defaultHeaders: { "HTTP-Referer": "https://github.com/sky-sight", "X-Title": "Sky Sight" },
  });

  // Insert/select statements for the rebuild.
  const insertSighting = db.prepare(
    `INSERT INTO sightings
      (id, created_at, observed_at, photo_uri, genus, species, varieties,
       features, accessories, confidence, reasoning, candidates,
       model_version, latitude, longitude)
     VALUES (@id, @created_at, @observed_at, @photo_uri, @genus, @species,
       @varieties, @features, @accessories, @confidence, @reasoning,
       @candidates, @model_version, @latitude, @longitude)`
  );
  const insertTaxon = db.prepare(
    `INSERT OR IGNORE INTO sighting_taxa (sighting_id, kind, taxon_id) VALUES (?, ?, ?)`
  );
  const insertPhoto = db.prepare(
    `INSERT INTO sighting_photos (sighting_id, position, uri) VALUES (?, ?, ?)`
  );
  const insertBox = db.prepare(
    `INSERT INTO sighting_boxes (sighting_id, photo_position, x, y, w, h) VALUES (?, ?, ?, ?, ?, ?)`
  );
  const photosOf = db.prepare(
    `SELECT uri FROM sighting_photos WHERE sighting_id = ? ORDER BY position ASC`
  );
  const deleteSighting = db.prepare(`DELETE FROM sightings WHERE id = ?`);

  const newPhotoBytes = new Map<string, Buffer>();
  let idCounter = 0;
  let variantsCreated = 0;
  let scenesSplit = 0;
  let keptAsIs = 0;

  for (let i = 0; i < willProcess; i++) {
    const row = rows[i];
    // Resolve this sighting's photo bytes, in position order.
    const uriRows = photosOf.all(row.id) as { uri: string }[];
    const photoNames = (
      uriRows.length > 0 ? uriRows.map((r) => r.uri) : row.photo_uri ? [row.photo_uri] : []
    ).map((u) => basename(u));
    const sceneBytes = photoNames
      .map((name) => inputPhotos.get(name))
      .filter((b): b is Buffer => b != null);

    const label = `${formatRowName(row)} (${row.id})`;
    if (sceneBytes.length === 0) {
      console.log(`  • ${label}: no photos in archive — kept unchanged.`);
      keptAsIs++;
      continue;
    }

    let clusters: VariantCluster[] = [];
    let shape = "";
    try {
      const scene = await analyzeScene(client, args.model, sceneBytes);
      clusters = scene.clusters;
      shape = scene.shapeResemblance;
    } catch (e) {
      console.log(`  • ${label}: analysis failed (${errMsg(e)}) — kept unchanged.`);
      keptAsIs++;
      continue;
    }

    if (clusters.length === 0) {
      console.log(`  • ${label}: no confident variants — kept unchanged.`);
      keptAsIs++;
      continue;
    }

    console.log(
      `  • ${label}: ${clusters.length} variant(s) → ${clusters
        .map((c) => `${c.letter}:${formatGuessName(c.guesses[0])} ${Math.round(c.guesses[0].confidence * 100)}%`)
        .join(", ")}  [shape: ${shape}]`
    );

    if (!args.apply) continue; // preview: report only

    // Replace the old sighting with one new sighting per variant.
    const writeScene = db.transaction(() => {
      deleteSighting.run(row.id); // cascades to taxa/photos/boxes (FK ON)
      for (const cluster of clusters) {
        const top = cluster.guesses[0];
        const id = newId(idCounter++);
        const names = sceneBytes.map((_, pos) => `${id}-${pos}.jpg`);
        names.forEach((name, pos) => newPhotoBytes.set(name, sceneBytes[pos]));

        insertSighting.run({
          id,
          created_at: row.created_at,
          observed_at: row.observed_at,
          photo_uri: names[0] ? photoPath(names[0]) : null,
          genus: top.observation.genus,
          species: JSON.stringify(top.observation.species),
          varieties: JSON.stringify(top.observation.varieties),
          features: JSON.stringify(top.observation.features),
          accessories: JSON.stringify(top.observation.accessories),
          confidence: top.confidence,
          reasoning: top.reasoning ?? null,
          candidates: JSON.stringify(cluster.guesses),
          model_version: `migrated:${args.model}`,
          latitude: row.latitude,
          longitude: row.longitude,
        });
        for (const ref of observationToTaxa(top.observation)) {
          insertTaxon.run(id, ref.kind, ref.id);
        }
        names.forEach((name, pos) => insertPhoto.run(id, pos, photoPath(name)));
        for (const d of cluster.detections) {
          if (d.photoIndex >= 0 && d.photoIndex < names.length) {
            insertBox.run(id, d.photoIndex, d.box.x, d.box.y, d.box.w, d.box.h);
          }
        }
        variantsCreated++;
      }
    });
    writeScene();
    scenesSplit++;
  }

  console.log("");
  if (!args.apply) {
    db.close();
    await fs.rm(tmpDb, { force: true });
    console.log("Preview complete. Re-run with --apply to migrate the whole backup.");
    return;
  }

  // Finalize the DB file and read its bytes back.
  db.pragma("wal_checkpoint(TRUNCATE)");
  db.close();
  const newDbBytes = await fs.readFile(tmpDb);
  await fs.rm(tmpDb, { force: true });

  await writeOutputZip(args.out, newDbBytes, inputPhotos, newPhotoBytes);

  console.log(
    `\nDone.\n  Scenes split into variants: ${scenesSplit}\n  New variant sightings:     ${variantsCreated}\n  Kept unchanged:            ${keptAsIs}\n  Output: ${args.out}`
  );
  console.log(
    "\nImport the migrated zip in the app (Dex → restore). This REPLACES the\n" +
      "current collection, so keep your original backup until you've confirmed it."
  );
}

/** Add the v2 column/table to a v1 DB snapshot (idempotent). */
function upgradeSchema(db: Database.Database): void {
  const cols = db.prepare("PRAGMA table_info(sightings)").all() as { name: string }[];
  if (!cols.some((c) => c.name === "candidates")) {
    db.exec("ALTER TABLE sightings ADD COLUMN candidates TEXT");
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS sighting_boxes (
      sighting_id TEXT NOT NULL,
      photo_position INTEGER NOT NULL,
      x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL,
      FOREIGN KEY (sighting_id) REFERENCES sightings(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_sighting_boxes ON sighting_boxes(sighting_id);
  `);
}

/** One model call → validated clusters, with retries on transient/parse errors. */
async function analyzeScene(
  client: OpenAI,
  model: string,
  sceneBytes: Buffer[]
): Promise<{ clusters: VariantCluster[]; shapeResemblance: string }> {
  const imageBlocks = sceneBytes.map((b) => ({
    type: "image_url" as const,
    image_url: { url: `data:image/jpeg;base64,${b.toString("base64")}` },
  }));
  const instruction =
    sceneBytes.length === 1
      ? "Detect every distinct cloud in this photo, box each one, and identify each as a JSON object conforming to the output format."
      : `These ${sceneBytes.length} photos are different angles/exposures of the SAME sky scene. Detect and box the clouds in each photo, cluster matching cloud types across the photos with shared letters, and identify each cluster. Return a JSON object conforming to the output format.`;

  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const response = await client.chat.completions.create({
        model,
        max_tokens: MAX_TOKENS,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: buildSystemPrompt() },
          { role: "user", content: [...imageBlocks, { type: "text", text: instruction }] },
        ],
      });
      const text = response.choices[0]?.message?.content;
      if (!text) throw new Error("empty response");
      const parsed = parseJsonObject(text);
      return {
        clusters: buildClusters(parsed, sceneBytes.length),
        shapeResemblance: extractShapeResemblance(parsed),
      };
    } catch (e) {
      lastError = e;
      if (attempt < MAX_ATTEMPTS) await delay(500 * attempt);
    }
  }
  throw lastError;
}

/** Rebuild the output zip: new DB, only the photos the new DB references, manifest. */
async function writeOutputZip(
  outPath: string,
  dbBytes: Buffer,
  inputPhotos: Map<string, Buffer>,
  newPhotoBytes: Map<string, Buffer>
): Promise<void> {
  // Re-open read-only to learn exactly which photo files the final DB needs.
  const tmp = join(tmpdir(), `skysight-out-${Date.now()}.db`);
  await fs.writeFile(tmp, dbBytes);
  const db = new Database(tmp, { readonly: true });
  const referenced = new Set<string>();
  for (const r of db.prepare("SELECT uri FROM sighting_photos").all() as { uri: string }[]) {
    referenced.add(basename(r.uri));
  }
  for (const r of db
    .prepare("SELECT photo_uri FROM sightings WHERE photo_uri IS NOT NULL")
    .all() as { photo_uri: string }[]) {
    referenced.add(basename(r.photo_uri));
  }
  const sightingsForManifest = db
    .prepare("SELECT * FROM sightings ORDER BY created_at DESC")
    .all() as SightingRow[];
  const taxaCount = (
    db.prepare("SELECT COUNT(*) AS n FROM (SELECT DISTINCT kind, taxon_id FROM sighting_taxa)").get() as {
      n: number;
    }
  ).n;
  db.close();
  await fs.rm(tmp, { force: true });

  const zip = new JSZip();
  zip.file("skysight.db", dbBytes);
  const folder = zip.folder("photos");
  const written: string[] = [];
  for (const name of referenced) {
    const bytes = newPhotoBytes.get(name) ?? inputPhotos.get(name);
    if (!bytes) {
      console.warn(`  ! referenced photo missing from sources: ${name}`);
      continue;
    }
    folder?.file(name, bytes);
    written.push(name);
  }

  const manifest = {
    app: "sky-sight",
    backupFormatVersion: BACKUP_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    stats: { totalSightings: sightingsForManifest.length, uniqueTaxa: taxaCount },
    photoFiles: written,
    sightings: sightingsForManifest.map(manifestSighting),
    migratedBy: "scripts/migrate-backup.ts",
  };
  zip.file("manifest.json", JSON.stringify(manifest, null, 2));

  const bytes = await zip.generateAsync({ type: "nodebuffer" });
  await fs.writeFile(outPath, bytes);
}

/** Shape a DB row like the app's Sighting (manifest is human-readable insurance). */
function manifestSighting(r: SightingRow) {
  const observation = {
    genus: r.genus,
    species: JSON.parse(r.species),
    varieties: JSON.parse(r.varieties),
    features: JSON.parse(r.features),
    accessories: JSON.parse(r.accessories),
  };
  let guesses: Candidate[];
  try {
    guesses = r.candidates ? (JSON.parse(r.candidates) as Candidate[]) : [];
  } catch {
    guesses = [];
  }
  if (guesses.length === 0) {
    guesses = [{ observation, confidence: r.confidence, reasoning: r.reasoning ?? undefined }];
  }
  return {
    id: r.id,
    createdAt: r.created_at,
    observedAt: r.observed_at,
    photoUri: r.photo_uri,
    observation,
    confidence: r.confidence,
    reasoning: r.reasoning,
    guesses,
    modelVersion: r.model_version,
    latitude: r.latitude,
    longitude: r.longitude,
  };
}

const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function formatRowName(r: SightingRow): string {
  const species = (JSON.parse(r.species) as string[])[0];
  return species ? `${r.genus} ${species}` : r.genus;
}
function formatGuessName(g: Candidate): string {
  const s = g.observation.species[0];
  return s ? `${g.observation.genus} ${s}` : g.observation.genus;
}

main().catch((e) => {
  console.error("\nMigration failed:", errMsg(e));
  process.exit(1);
});
