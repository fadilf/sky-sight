import { validateObservation } from "../taxonomy";
import type { Observation } from "../taxonomy/types";
import {
  MAX_GUESSES_PER_CLUSTER,
  MIN_VARIANT_CONFIDENCE,
  type BoundingBox,
  type Candidate,
  type Detection,
  type VariantCluster,
} from "./types";

// shapeResemblance is a required field; if the model omits it despite the
// prompt, fall back to a neutral phrase rather than dropping the contract.
export const SHAPE_RESEMBLANCE_FALLBACK = "a wisp still deciding what to become";

/** Shape of a single guess as the model emits it (pre-validation). */
interface RawGuess {
  genus?: string;
  species?: string[];
  varieties?: string[];
  features?: string[];
  accessories?: string[];
  confidence?: number;
  reasoning?: string;
}

/**
 * Shape of a single detection box. The model (Gemini) emits the native array
 * form [ymin, xmin, ymax, xmax] on a 0–1000 scale. The {x,y,w,h} object form is
 * a legacy/fallback shape from other providers, in top-left + size 0–1 fractions.
 */
type RawBox = number[] | { x?: number; y?: number; w?: number; h?: number };

interface RawDetection {
  image?: number;
  box?: RawBox;
}

interface RawCloud {
  letter?: string;
  detections?: RawDetection[];
  guesses?: RawGuess[];
}

export interface RawScene {
  clouds?: RawCloud[];
  shape_resemblance?: string | null;
}

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

/** Letters A, B, C … used to backfill a missing cluster label. */
const letterAt = (i: number): string => String.fromCharCode(65 + (i % 26));

function normalizeBox(raw: RawBox | undefined): BoundingBox | null {
  if (!raw) return null;
  let x: number, y: number, w: number, h: number;
  if (Array.isArray(raw)) {
    if (raw.length < 4) return null;
    // Native Gemini form: [ymin, xmin, ymax, xmax] on a 0–1000 scale. Some
    // models ignore the scale and emit 0–1 fractions instead; detect by peak
    // magnitude and divide accordingly, then convert corners → top-left+size.
    const [ymin, xmin, ymax, xmax] = raw;
    if (
      ![ymin, xmin, ymax, xmax].every(
        (n) => typeof n === "number" && Number.isFinite(n)
      )
    ) {
      return null;
    }
    const scale = Math.max(ymin, xmin, ymax, xmax) > 1 ? 1000 : 1;
    x = xmin / scale;
    y = ymin / scale;
    w = (xmax - xmin) / scale;
    h = (ymax - ymin) / scale;
  } else {
    // Legacy object form: top-left + size, already 0–1 fractions.
    x = raw.x ?? NaN;
    y = raw.y ?? NaN;
    w = raw.w ?? NaN;
    h = raw.h ?? NaN;
  }
  if (![x, y, w, h].every((n) => typeof n === "number" && Number.isFinite(n))) {
    return null;
  }
  x = clamp01(x);
  y = clamp01(y);
  w = clamp01(w);
  h = clamp01(h);
  if (w <= 0 || h <= 0) return null;
  // Keep the box inside the frame.
  if (x + w > 1) w = 1 - x;
  if (y + h > 1) h = 1 - y;
  return { x, y, w, h };
}

function toDetections(
  raw: RawDetection[] | undefined,
  numImages: number
): Detection[] {
  const out: Detection[] = [];
  for (const d of raw ?? []) {
    const box = normalizeBox(d.box);
    if (!box) continue;
    const idx = typeof d.image === "number" ? Math.trunc(d.image) : 0;
    if (idx < 0 || idx >= numImages) continue;
    out.push({ photoIndex: idx, box });
  }
  return out;
}

/** Validated guesses for one cloud, ≥ threshold, sorted desc, capped. */
function toGuesses(raw: RawGuess[] | undefined): Candidate[] {
  const guesses: Candidate[] = [];
  for (const g of raw ?? []) {
    if (typeof g.confidence !== "number" || g.confidence < MIN_VARIANT_CONFIDENCE) {
      continue;
    }
    const observation: Observation = {
      genus: g.genus ?? "",
      species: g.species ?? [],
      varieties: g.varieties ?? [],
      features: g.features ?? [],
      accessories: g.accessories ?? [],
    };
    if (validateObservation(observation).length > 0) continue;
    guesses.push({
      observation,
      confidence: g.confidence,
      reasoning: g.reasoning,
    });
  }
  guesses.sort((a, b) => b.confidence - a.confidence);
  return guesses.slice(0, MAX_GUESSES_PER_CLUSTER);
}

/**
 * Turns a parsed model response into validated clusters: each cloud's guesses
 * are run through the WMO taxonomy gate and the confidence floor, clusters with
 * no surviving guess are dropped, and the rest are sorted by their best guess.
 * Pure and free of React Native imports, so both the live classifier and the
 * offline migration script share exactly this logic.
 */
export function buildClusters(
  parsed: RawScene,
  numImages: number
): VariantCluster[] {
  const clusters: VariantCluster[] = [];
  (parsed.clouds ?? []).forEach((cloud, i) => {
    const guesses = toGuesses(cloud.guesses);
    if (guesses.length === 0) return;
    clusters.push({
      letter:
        typeof cloud.letter === "string" && cloud.letter.trim().length > 0
          ? cloud.letter.trim().toUpperCase().slice(0, 2)
          : letterAt(i),
      detections: toDetections(cloud.detections, numImages),
      guesses,
    });
  });
  clusters.sort((a, b) => b.guesses[0].confidence - a.guesses[0].confidence);
  return clusters;
}

export function extractShapeResemblance(parsed: RawScene): string {
  const raw = parsed.shape_resemblance;
  return typeof raw === "string" && raw.trim().length > 0
    ? raw.trim()
    : SHAPE_RESEMBLANCE_FALLBACK;
}

/**
 * Parse the model's JSON object, tolerating two common deviations: a ```json
 * fence wrapper, and trailing prose after the object. Throws if no complete
 * object is present (e.g. truncated mid-reply) — callers treat that as retriable.
 */
export function parseJsonObject(text: string): RawScene {
  const stripped = stripCodeFences(text);
  try {
    return JSON.parse(stripped);
  } catch {
    const first = stripped.indexOf("{");
    const last = stripped.lastIndexOf("}");
    if (first !== -1 && last > first) {
      return JSON.parse(stripped.slice(first, last + 1));
    }
    throw new Error("no complete JSON object found");
  }
}

/** Some models wrap JSON in ```json fences despite json_object mode; strip them. */
function stripCodeFences(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return fenced ? fenced[1] : trimmed;
}
