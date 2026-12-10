import { Directory, File, Paths } from "expo-file-system";
import { useEffect, useState } from "react";
import { totalBytes, type ManifestFile, type ModelManifest } from "./manifest";

/**
 * Downloads and tracks the on-device model package.
 *
 * Layout: Paths.document/models/<version>/{detector,backbone,head}.onnx + manifest.json.
 * manifest.json is written LAST, after every file's size and MD5 check out, so its presence is the
 * "ready" marker. This folder is separate from the collection (SQLite/ and photos/), and backups
 * (src/storage/backup.ts) only zip the DB and photos, so models are never exported or restored.
 */
export const MODEL_MANIFEST_URL =
  process.env.EXPO_PUBLIC_MODEL_MANIFEST_URL ??
  "https://github.com/fadilf/sky-sight/releases/download/models-v1/manifest.json";

export type ModelStatus = "missing" | "downloading" | "ready" | "error";

export interface ModelState {
  status: ModelStatus;
  /** 0–1 while downloading. */
  progress?: number;
  error?: string;
  version?: string;
  /** Total download size, once the manifest is known. */
  bytes?: number;
}

const root = () => new Directory(Paths.document, "models");
const MANIFEST = "manifest.json";

let state: ModelState = { status: "missing" };
let initialised = false;
const listeners = new Set<(s: ModelState) => void>();
let abort: AbortController | null = null;

function setState(s: ModelState) {
  state = s;
  listeners.forEach((l) => l(s));
}

/** The newest folder under models/ whose manifest.json exists and whose files are all present. */
function findReady(): { dir: Directory; manifest: ModelManifest } | null {
  const r = root();
  if (!r.exists) return null;
  for (const entry of r.list()) {
    if (!(entry instanceof Directory) || entry.uri.replace(/\/$/, "").endsWith(".partial")) continue;
    const mf = new File(entry, MANIFEST);
    if (!mf.exists) continue;
    try {
      const manifest = JSON.parse(mf.textSync()) as ModelManifest;
      const complete = manifest.files.every((f) => {
        const file = new File(entry, f.name);
        return file.exists && file.size === f.bytes;
      });
      if (complete) return { dir: entry, manifest };
    } catch {
      // A corrupt manifest means the folder isn't usable; ignore it.
    }
  }
  return null;
}

function refresh(): ModelState {
  const ready = findReady();
  if (ready) {
    setState({ status: "ready", version: ready.manifest.version, bytes: totalBytes(ready.manifest) });
  } else if (state.status !== "downloading") {
    setState({ status: state.status === "error" ? "error" : "missing", error: state.error, bytes: state.bytes });
  }
  return state;
}

export function getModelState(): ModelState {
  if (!initialised) {
    initialised = true;
    refresh();
  }
  return state;
}

export function useModelState(): ModelState {
  const [s, set] = useState<ModelState>(getModelState);
  useEffect(() => {
    listeners.add(set);
    set(getModelState());
    return () => {
      listeners.delete(set);
    };
  }, []);
  return s;
}

/** The ready model folder URI (ending in "/"), or null. */
export function readyModelDir(): string | null {
  const ready = findReady();
  return ready ? ensureSlash(ready.dir.uri) : null;
}

export function readyManifest(): ModelManifest | null {
  return findReady()?.manifest ?? null;
}

const ensureSlash = (uri: string) => (uri.endsWith("/") ? uri : `${uri}/`);

export async function fetchManifest(): Promise<ModelManifest> {
  const res = await fetch(MODEL_MANIFEST_URL);
  if (!res.ok) throw new Error(`Couldn't fetch the model list (HTTP ${res.status}).`);
  return (await res.json()) as ModelManifest;
}

function verify(file: File, expected: ManifestFile): void {
  const info = file.info({ md5: true });
  if (!info.exists || info.size !== expected.bytes) {
    throw new Error(`${expected.name} is incomplete (${info.size ?? 0} of ${expected.bytes} bytes).`);
  }
  if (info.md5 && info.md5.toLowerCase() !== expected.md5.toLowerCase()) {
    throw new Error(`${expected.name} failed its integrity check.`);
  }
}

/** Downloads `files` into `dir`, reporting overall progress (0–1). Skips files that already verify. */
async function downloadAll(dir: Directory, files: ManifestFile[], onProgress: (p: number) => void, signal: AbortSignal) {
  const total = files.reduce((s, f) => s + f.bytes, 0);
  let done = 0;
  for (const f of files) {
    const dest = new File(dir, f.name);
    try {
      if (dest.exists) {
        verify(dest, f);
        done += f.bytes;
        onProgress(done / total);
        continue;
      }
    } catch {
      dest.delete();
    }
    try {
      await File.downloadFileAsync(f.url, dest, {
        idempotent: true,
        signal,
        onProgress: ({ bytesWritten }) => onProgress((done + bytesWritten) / total),
      });
      verify(dest, f);
    } catch (e) {
      if (dest.exists) dest.delete();
      throw e;
    }
    done += f.bytes;
    onProgress(done / total);
  }
}

/** Downloads the model package (~135 MB). Safe to call again after a failure: verified files are kept. */
export async function downloadModels(): Promise<void> {
  if (state.status === "downloading") return;
  abort = new AbortController();
  setState({ status: "downloading", progress: 0 });
  try {
    const manifest = await fetchManifest();
    setState({ status: "downloading", progress: 0, version: manifest.version, bytes: totalBytes(manifest) });
    const r = root();
    if (!r.exists) r.create({ intermediates: true, idempotent: true });
    const staging = new Directory(r, `${manifest.version}.partial`);
    if (!staging.exists) staging.create({ idempotent: true });
    let last = 0;
    await downloadAll(staging, manifest.files, (p) => {
      if (p - last >= 0.005 || p === 1) {
        last = p;
        setState({ status: "downloading", progress: p, version: manifest.version, bytes: totalBytes(manifest) });
      }
    }, abort.signal);
    // Ready marker last, then swap the staging folder into place.
    new File(staging, MANIFEST).write(JSON.stringify(manifest));
    const final = new Directory(r, manifest.version);
    if (final.exists) final.delete();
    staging.rename(manifest.version);
    // Only now remove other versions.
    for (const entry of r.list()) {
      if (entry instanceof Directory && !entry.uri.replace(/\/$/, "").endsWith(`/${manifest.version}`)) entry.delete();
    }
    refresh();
  } catch (e) {
    const aborted = abort?.signal.aborted;
    setState({ status: aborted ? "missing" : "error", error: aborted ? undefined : (e as Error).message });
  } finally {
    abort = null;
  }
}

export function cancelDownload(): void {
  abort?.abort();
}

/** Deletes every downloaded model file (never touches the collection). */
export async function deleteModels(): Promise<void> {
  cancelDownload();
  const { unloadModels } = await import("../../modules/sky-sight-ml");
  await unloadModels();
  const r = root();
  if (r.exists) r.delete();
  setState({ status: "missing" });
}

/** Downloads the parity-test fixtures into <model dir>/fixtures/ and returns that folder's URI. */
export async function downloadFixtures(manifest: ModelManifest): Promise<string> {
  const dir = readyModelDir();
  if (!dir || !manifest.fixtures) throw new Error("Models aren't ready, or this model version has no self-test.");
  const fx = new Directory(dir, "fixtures");
  if (!fx.exists) fx.create({ idempotent: true });
  await downloadAll(fx, manifest.fixtures, () => {}, new AbortController().signal);
  return ensureSlash(fx.uri);
}

export const readTextFile = async (uri: string): Promise<string> => new File(uri).text();
