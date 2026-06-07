import { Directory, File, Paths } from "expo-file-system";
import * as SQLite from "expo-sqlite";
import { observationToTaxa } from "../taxonomy";
import type { Observation, TaxonKind } from "../taxonomy/types";

const DB_NAME = "skysight.db";
const PHOTO_DIR = "photos";

export interface Sighting {
  id: string;
  createdAt: number;
  /** When the sky was observed, if confirmed by the user. Null falls back to createdAt for display. */
  observedAt: number | null;
  photoUri: string | null;
  observation: Observation;
  confidence: number;
  reasoning: string | null;
  modelVersion: string | null;
  latitude: number | null;
  longitude: number | null;
}

export interface AddSightingInput {
  observation: Observation;
  /** All photos taken for this sighting. The first becomes the cover thumbnail. */
  photoUris?: string[];
  confidence: number;
  reasoning?: string;
  modelVersion?: string;
  /** User-confirmed time of observation (epoch ms). Optional. */
  observedAt?: number;
  latitude?: number;
  longitude?: number;
}

export interface CollectionStats {
  totalSightings: number;
  uniqueTaxa: number;
}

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
  model_version: string | null;
  latitude: number | null;
  longitude: number | null;
}

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

const getDb = (): Promise<SQLite.SQLiteDatabase> => {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DB_NAME);
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;
        CREATE TABLE IF NOT EXISTS sightings (
          id TEXT PRIMARY KEY NOT NULL,
          created_at INTEGER NOT NULL,
          observed_at INTEGER,
          photo_uri TEXT,
          genus TEXT NOT NULL,
          species TEXT NOT NULL,
          varieties TEXT NOT NULL,
          features TEXT NOT NULL,
          accessories TEXT NOT NULL,
          confidence REAL NOT NULL,
          reasoning TEXT,
          model_version TEXT,
          latitude REAL,
          longitude REAL
        );
        CREATE TABLE IF NOT EXISTS sighting_taxa (
          sighting_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          taxon_id TEXT NOT NULL,
          PRIMARY KEY (sighting_id, kind, taxon_id),
          FOREIGN KEY (sighting_id) REFERENCES sightings(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_sighting_taxa_taxon
          ON sighting_taxa(kind, taxon_id);
        CREATE TABLE IF NOT EXISTS sighting_photos (
          sighting_id TEXT NOT NULL,
          position INTEGER NOT NULL,
          uri TEXT NOT NULL,
          PRIMARY KEY (sighting_id, position),
          FOREIGN KEY (sighting_id) REFERENCES sightings(id) ON DELETE CASCADE
        );
      `);
      await migrate(db);
      return db;
    })();
  }
  return dbPromise;
};

/**
 * Adds columns introduced after the initial schema. `CREATE TABLE IF NOT EXISTS`
 * is a no-op on an existing table, so new columns must be patched in explicitly.
 */
const migrate = async (db: SQLite.SQLiteDatabase): Promise<void> => {
  const columns = await db.getAllAsync<{ name: string }>(
    `PRAGMA table_info(sightings)`
  );
  const has = (name: string) => columns.some((c) => c.name === name);
  if (!has("observed_at")) {
    await db.execAsync(`ALTER TABLE sightings ADD COLUMN observed_at INTEGER`);
  }
};

/** Eagerly open + migrate the DB (e.g. on app start). Safe to call repeatedly. */
export const initCollection = async (): Promise<void> => {
  await getDb();
};

/**
 * Closes the cached connection and clears the promise so the next `getDb()`
 * opens a fresh handle. The restore flow uses this before overwriting the
 * SQLite file on disk.
 */
export const closeDatabase = async (): Promise<void> => {
  if (!dbPromise) return;
  const db = await dbPromise;
  dbPromise = null;
  await db.closeAsync();
};

/**
 * Rewrites every photo URI in the DB to point at this install's photo dir.
 * Photo URIs are absolute file:// paths that embed the package name and
 * install-specific data directory, so a DB restored from another install
 * carries dangling paths until rehomed here.
 */
export const rehomePhotoUris = async (): Promise<void> => {
  const db = await getDb();
  const dir = new Directory(Paths.document, PHOTO_DIR);
  const prefix = dir.uri.endsWith("/") ? dir.uri : `${dir.uri}/`;
  const basename = (u: string) => {
    const i = u.lastIndexOf("/");
    return i >= 0 ? u.substring(i + 1) : u;
  };
  await db.withTransactionAsync(async () => {
    const covers = await db.getAllAsync<{ id: string; photo_uri: string }>(
      `SELECT id, photo_uri FROM sightings WHERE photo_uri IS NOT NULL`
    );
    for (const r of covers) {
      await db.runAsync(`UPDATE sightings SET photo_uri = ? WHERE id = ?`, [
        `${prefix}${basename(r.photo_uri)}`,
        r.id,
      ]);
    }
    const all = await db.getAllAsync<{
      sighting_id: string;
      position: number;
      uri: string;
    }>(`SELECT sighting_id, position, uri FROM sighting_photos`);
    for (const r of all) {
      await db.runAsync(
        `UPDATE sighting_photos SET uri = ?
         WHERE sighting_id = ? AND position = ?`,
        [`${prefix}${basename(r.uri)}`, r.sighting_id, r.position]
      );
    }
  });
};

const generateId = (): string =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/**
 * Copies a capture (typically a cache-directory file that the OS may evict)
 * into the app's permanent document directory. Returns the new URI, or null if
 * the copy failed (we still keep the sighting, just without a thumbnail).
 */
const persistPhoto = (
  sourceUri: string,
  sightingId: string,
  index: number
): string | null => {
  try {
    const dir = new Directory(Paths.document, PHOTO_DIR);
    if (!dir.exists) dir.create();
    const dest = new File(dir, `${sightingId}-${index}.jpg`);
    new File(sourceUri).copy(dest);
    return dest.uri;
  } catch (e) {
    if (__DEV__) console.warn("[collection] Failed to persist photo:", e);
    return null;
  }
};

export const addSighting = async (
  input: AddSightingInput
): Promise<Sighting> => {
  const db = await getDb();
  const id = generateId();
  const createdAt = Date.now();
  const persistedUris = (input.photoUris ?? [])
    .map((uri, i) => persistPhoto(uri, id, i))
    .filter((u): u is string => u !== null);
  const photoUri = persistedUris[0] ?? null;
  const obs = input.observation;

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO sightings
        (id, created_at, observed_at, photo_uri, genus, species, varieties,
         features, accessories, confidence, reasoning, model_version,
         latitude, longitude)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        createdAt,
        input.observedAt ?? null,
        photoUri,
        obs.genus,
        JSON.stringify(obs.species),
        JSON.stringify(obs.varieties),
        JSON.stringify(obs.features),
        JSON.stringify(obs.accessories),
        input.confidence,
        input.reasoning ?? null,
        input.modelVersion ?? null,
        input.latitude ?? null,
        input.longitude ?? null,
      ]
    );
    for (const ref of observationToTaxa(obs)) {
      await db.runAsync(
        `INSERT OR IGNORE INTO sighting_taxa (sighting_id, kind, taxon_id)
         VALUES (?, ?, ?)`,
        [id, ref.kind, ref.id]
      );
    }
    for (let i = 0; i < persistedUris.length; i++) {
      await db.runAsync(
        `INSERT INTO sighting_photos (sighting_id, position, uri)
         VALUES (?, ?, ?)`,
        [id, i, persistedUris[i]]
      );
    }
  });

  return {
    id,
    createdAt,
    observedAt: input.observedAt ?? null,
    photoUri,
    observation: obs,
    confidence: input.confidence,
    reasoning: input.reasoning ?? null,
    modelVersion: input.modelVersion ?? null,
    latitude: input.latitude ?? null,
    longitude: input.longitude ?? null,
  };
};

/**
 * A consistent byte-image of the entire database, safe to write to a backup.
 * `serializeAsync` snapshots committed state, so this is correct even in WAL
 * mode without manually copying the `-wal`/`-shm` sidecar files.
 */
export const serializeDatabase = async (): Promise<Uint8Array> => {
  const db = await getDb();
  return db.serializeAsync("main");
};

/** Every photo file the collection has persisted, for inclusion in a backup. */
export const listPhotoFiles = (): File[] => {
  const dir = new Directory(Paths.document, PHOTO_DIR);
  if (!dir.exists) return [];
  return dir.list().filter((entry): entry is File => entry instanceof File);
};

/** Set of every collected taxon's key (see taxonKey), for marking the dex. */
export const getCollectedKeys = async (): Promise<Set<string>> => {
  const db = await getDb();
  const rows = await db.getAllAsync<{ kind: string; taxon_id: string }>(
    `SELECT DISTINCT kind, taxon_id FROM sighting_taxa`
  );
  return new Set(rows.map((r) => `${r.kind}:${r.taxon_id}`));
};

export const getStats = async (): Promise<CollectionStats> => {
  const db = await getDb();
  const sightings = await db.getFirstAsync<{ n: number }>(
    `SELECT COUNT(*) AS n FROM sightings`
  );
  const taxa = await db.getFirstAsync<{ n: number }>(
    `SELECT COUNT(*) AS n FROM (SELECT DISTINCT kind, taxon_id FROM sighting_taxa)`
  );
  return {
    totalSightings: sightings?.n ?? 0,
    uniqueTaxa: taxa?.n ?? 0,
  };
};

const rowToSighting = (r: SightingRow): Sighting => ({
  id: r.id,
  createdAt: r.created_at,
  observedAt: r.observed_at,
  photoUri: r.photo_uri,
  observation: {
    genus: r.genus,
    species: JSON.parse(r.species),
    varieties: JSON.parse(r.varieties),
    features: JSON.parse(r.features),
    accessories: JSON.parse(r.accessories),
  },
  confidence: r.confidence,
  reasoning: r.reasoning,
  modelVersion: r.model_version,
  latitude: r.latitude,
  longitude: r.longitude,
});

export const getSightings = async (): Promise<Sighting[]> => {
  const db = await getDb();
  const rows = await db.getAllAsync<SightingRow>(
    `SELECT * FROM sightings ORDER BY created_at DESC`
  );
  return rows.map(rowToSighting);
};

export const getSightingsForTaxon = async (
  kind: TaxonKind,
  id: string
): Promise<Sighting[]> => {
  const db = await getDb();
  const rows = await db.getAllAsync<SightingRow>(
    `SELECT s.* FROM sightings s
     JOIN sighting_taxa t ON t.sighting_id = s.id
     WHERE t.kind = ? AND t.taxon_id = ?
     ORDER BY s.created_at DESC`,
    [kind, id]
  );
  return rows.map(rowToSighting);
};

export const getSightingById = async (
  id: string
): Promise<Sighting | null> => {
  const db = await getDb();
  const row = await db.getFirstAsync<SightingRow>(
    `SELECT * FROM sightings WHERE id = ?`,
    [id]
  );
  return row ? rowToSighting(row) : null;
};

/**
 * All photo URIs for a sighting, in capture order. Falls back to the cover
 * photo for legacy sightings recorded before per-photo storage existed.
 */
export const getSightingPhotos = async (id: string): Promise<string[]> => {
  const db = await getDb();
  const rows = await db.getAllAsync<{ uri: string }>(
    `SELECT uri FROM sighting_photos WHERE sighting_id = ? ORDER BY position ASC`,
    [id]
  );
  if (rows.length > 0) return rows.map((r) => r.uri);
  const cover = await db.getFirstAsync<{ photo_uri: string | null }>(
    `SELECT photo_uri FROM sightings WHERE id = ?`,
    [id]
  );
  return cover?.photo_uri ? [cover.photo_uri] : [];
};
