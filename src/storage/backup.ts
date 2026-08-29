import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import JSZip from "jszip";
import {
  closeDatabase,
  getSightings,
  getStats,
  listPhotoFiles,
  rehomePhotoUris,
  serializeDatabase,
} from "./collection";

// v2 adds per-variant guess lists (the `candidates` column) and the
// `sighting_boxes` table to the DB snapshot. The archive layout is unchanged, so
// a v1 backup still restores cleanly — the new column/table are added by migrate().
const BACKUP_FORMAT_VERSION = 2;

const DB_NAME = "skysight.db";
const PHOTO_DIR = "photos";
// expo-sqlite stores databases at `<filesDir>/SQLite/`, which is the same
// physical path as `Paths.document/SQLite/`. We can't use
// SQLite.defaultDatabaseDirectory directly — it returns a bare absolute path
// (no `file://`), and the new file-system API requires a URI.
const DB_SUBDIR = "SQLite";

export interface BackupResult {
  /** URI of the generated zip in the selected destination or app cache. */
  uri: string;
  fileName: string;
  sightingCount: number;
  photoCount: number;
}

/** `2026-05-27T13-04-09-123` — filesystem-safe, sorts chronologically. */
const timestampSlug = (d: Date): string =>
  d.toISOString().replace(/[:.]/g, "-").replace("Z", "");

/**
 * Bundles the full collection — a consistent SQLite snapshot, every persisted
 * photo, and a human-readable JSON manifest — into a single zip in the cache
 * directory. The DB is the source of truth on restore; the JSON is redundant
 * insurance that stays readable even if the binary format ever breaks. When a
 * destination URI is supplied, the archive is written directly there;
 * otherwise it is written to cache for the share-sheet flow.
 */
export const createBackup = async (
  destinationUri?: string
): Promise<BackupResult> => {
  const now = new Date();
  const zip = new JSZip();

  const dbBytes = await serializeDatabase();
  zip.file("skysight.db", dbBytes);

  const photos = listPhotoFiles();
  const photoFolder = zip.folder("photos");
  for (const photo of photos) {
    // base64 keeps the JPEG bytes intact through JSZip's text-oriented API.
    photoFolder?.file(photo.name, await photo.base64(), { base64: true });
  }

  const [sightings, stats] = await Promise.all([getSightings(), getStats()]);
  const manifest = {
    app: "sky-sight",
    backupFormatVersion: BACKUP_FORMAT_VERSION,
    exportedAt: now.toISOString(),
    stats,
    photoFiles: photos.map((p) => p.name),
    sightings,
  };
  zip.file("manifest.json", JSON.stringify(manifest, null, 2));

  const bytes = await zip.generateAsync({ type: "uint8array" });
  const fileName = `sky-sight-backup-${timestampSlug(now)}.zip`;
  const destination = destinationUri ? new Directory(destinationUri) : undefined;
  const out = destination
    ? destination.createFile(fileName, "application/zip")
    : new File(Paths.cache, fileName);
  if (!destination && out.exists) out.delete();
  out.write(bytes);

  return {
    uri: out.uri,
    fileName,
    sightingCount: stats.totalSightings,
    photoCount: photos.length,
  };
};

export interface RestoreResult {
  sightingCount: number;
  photoCount: number;
  exportedAt: string;
}

interface RestoreManifest {
  app?: string;
  backupFormatVersion?: number;
  exportedAt?: string;
  stats?: { totalSightings?: number };
}

/**
 * Replaces the local collection with the contents of a backup zip. The
 * existing SQLite file and every persisted photo are deleted; the archive's
 * DB snapshot and photos take their place; photo URIs in the restored DB are
 * rehomed to this install's documents directory (cross-device or cross-install
 * restores would otherwise hold stale absolute paths).
 */
export const restoreBackup = async (zipUri: string): Promise<RestoreResult> => {
  const archive = new File(zipUri);
  if (!archive.exists) throw new Error("Backup file not found.");
  const zipBytes = await archive.bytes();
  const zip = await JSZip.loadAsync(zipBytes);

  const manifestEntry = zip.file("manifest.json");
  if (!manifestEntry) {
    throw new Error("Not a Sky Sight backup: manifest.json missing.");
  }
  const manifest = JSON.parse(
    await manifestEntry.async("string")
  ) as RestoreManifest;
  if (manifest.app !== "sky-sight") {
    throw new Error("This zip is not a Sky Sight backup.");
  }
  if ((manifest.backupFormatVersion ?? 0) > BACKUP_FORMAT_VERSION) {
    throw new Error(
      `Backup format ${manifest.backupFormatVersion} is newer than this app supports.`
    );
  }

  const dbEntry = zip.file(DB_NAME);
  if (!dbEntry) throw new Error("Backup is missing the database snapshot.");
  const dbBytes = await dbEntry.async("uint8array");

  await closeDatabase();

  const dbDir = new Directory(Paths.document, DB_SUBDIR);
  if (!dbDir.exists) dbDir.create({ intermediates: true });
  // WAL/SHM sidecars track the previous DB's transactions — discard with it.
  for (const name of [DB_NAME, `${DB_NAME}-wal`, `${DB_NAME}-shm`]) {
    const f = new File(dbDir, name);
    if (f.exists) f.delete();
  }
  new File(dbDir, DB_NAME).write(dbBytes);

  const photoDir = new Directory(Paths.document, PHOTO_DIR);
  if (photoDir.exists) {
    for (const entry of photoDir.list()) {
      if (entry instanceof File) entry.delete();
    }
  } else {
    photoDir.create();
  }
  let photoCount = 0;
  const photosFolder = zip.folder("photos");
  if (photosFolder) {
    const entries: { name: string; entry: JSZip.JSZipObject }[] = [];
    photosFolder.forEach((relPath, entry) => {
      if (!entry.dir) entries.push({ name: relPath, entry });
    });
    for (const { name, entry } of entries) {
      const bytes = await entry.async("uint8array");
      const out = new File(photoDir, name);
      if (out.exists) out.delete();
      out.write(bytes);
      photoCount++;
    }
  }

  await rehomePhotoUris();

  return {
    sightingCount: manifest.stats?.totalSightings ?? 0,
    photoCount,
    exportedAt: manifest.exportedAt ?? "",
  };
};

/**
 * Creates a backup and opens the system share sheet so the user can save it to
 * a computer, Drive, email, etc. Resolves once the dialog is dismissed.
 * Throws if sharing is unavailable on the platform.
 */
export const shareBackup = async (): Promise<BackupResult> => {
  const result = await createBackup();
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error("Sharing is not available on this device.");
  }
  await Sharing.shareAsync(result.uri, {
    mimeType: "application/zip",
    dialogTitle: "Save Sky Sight backup",
    UTI: "public.zip-archive",
  });
  return result;
};
