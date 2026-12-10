import {
  analyze,
  loadModels,
  type NativeBox,
  type NativeModelConfig,
} from "../../../modules/sky-sight-ml";
import type { ModelManifest } from "../../models/manifest";
import { validateObservation } from "../../taxonomy";
import type { Observation } from "../../taxonomy/types";
import {
  MAX_GUESSES_PER_CLUSTER,
  MIN_VARIANT_CONFIDENCE,
  type BoundingBox,
  type Candidate,
  type Classifier,
  type ClassifierInput,
  type Detection,
  type SceneAnalysis,
  type VariantCluster,
} from "../types";

/** The models are loaded once per folder and kept in memory (≈140 MB). */
let loadedDir: string | null = null;
let loading: Promise<void> | null = null;

export function nativeConfig(m: ModelManifest): NativeModelConfig {
  return {
    detInput: m.detector.input,
    detMean: m.detector.mean,
    detStd: m.detector.std,
    vitInput: m.backbone.input,
    vitMean: m.backbone.mean,
    vitStd: m.backbone.std,
    scoreThreshold: m.detector.score_threshold,
    nmsIou: m.detector.nms_iou,
    topK: m.detector.top_k,
    cropPadding: m.backbone.crop_padding,
    genusIndex: m.detector.classes.map((c) => m.head.genera.indexOf(c)),
    numGenera: m.head.genera.length,
    threads: 4,
  };
}

export async function ensureLoaded(modelDir: string, m: ModelManifest): Promise<void> {
  if (loadedDir === modelDir) return;
  if (!loading) {
    loading = loadModels(modelDir, nativeConfig(m))
      .then(() => {
        loadedDir = modelDir;
      })
      .finally(() => {
        loading = null;
      });
  }
  await loading;
}

const sigmoid = (x: number): number => 1 / (1 + Math.exp(-x));

/** Piecewise-linear interpolation through the manifest's isotonic calibration points. */
export function calibrate(m: ModelManifest, score: number): number {
  const { scores, genus_probability: p } = m.calibration;
  if (score <= scores[0]) return p[0];
  for (let i = 1; i < scores.length; i++) {
    if (score <= scores[i]) {
      const t = (score - scores[i - 1]) / (scores[i] - scores[i - 1]);
      return p[i - 1] + t * (p[i] - p[i - 1]);
    }
  }
  return p[p.length - 1];
}

/** The subtypes the stage-2 head is confident about, for a box whose genus is `genus`. */
function subtypes(m: ModelManifest, b: NativeBox, genus: string): Pick<Observation, "species" | "varieties" | "features"> {
  const out = { species: [] as string[], varieties: [] as string[], features: [] as string[] };
  if (m.thresholds.specials.includes(genus)) return out;
  // Species: softmax over this genus's species only.
  const idx = m.head.species.map((s, i) => (s.split(" ")[0] === genus ? i : -1)).filter((i) => i >= 0);
  if (idx.length > 0) {
    const max = Math.max(...idx.map((i) => b.speciesLogits[i]));
    const exps = idx.map((i) => Math.exp(b.speciesLogits[i] - max));
    const sum = exps.reduce((a, c) => a + c, 0);
    const best = exps.indexOf(Math.max(...exps));
    if (exps[best] / sum >= m.thresholds.species) out.species = [m.head.species[idx[best]].split(" ")[1]];
  }
  m.head.varieties.forEach((v, i) => {
    const t = m.thresholds.varieties[v];
    if (t != null && sigmoid(b.varietyLogits[i]) >= t) out.varieties.push(v);
  });
  m.head.features.forEach((f, i) => {
    const t = m.thresholds.features[f];
    if (t != null && sigmoid(b.featureLogits[i]) >= t) out.features.push(f);
  });
  return out;
}

/** Build a WMO-valid observation, dropping subtypes the atlas doesn't allow (the trust gate). */
function validObservation(genus: string, sub: Pick<Observation, "species" | "varieties" | "features">): Observation | null {
  const obs: Observation = { genus, accessories: [], ...sub };
  if (validateObservation(obs).length === 0) return obs;
  const problems = new Set(validateObservation(obs).map((p) => `${p.kind}:${p.id}`));
  const keep = (kind: string) => (id: string) => !problems.has(`${kind}:${id}`);
  const pruned: Observation = {
    genus,
    accessories: [],
    species: obs.species.filter(keep("species")),
    varieties: obs.varieties.filter(keep("variety")),
    features: obs.features.filter(keep("feature")),
  };
  return validateObservation(pruned).length === 0 ? pruned : null;
}

const toBox = ([x0, y0, x1, y1]: [number, number, number, number]): BoundingBox => ({
  x: x0,
  y: y0,
  w: Math.max(0, x1 - x0),
  h: Math.max(0, y1 - y0),
});

const pct = (n: number) => `${Math.round(n * 100)}%`;

/** Candidates for one box: its detector class with subtypes, plus the next-best genus. */
function boxGuesses(m: ModelManifest, b: NativeBox): Candidate[] {
  const out: Candidate[] = [];
  const ranked = b.probs.map((p, cls) => ({ p, cls })).sort((a, c) => c.p - a.p);
  for (const { p, cls } of ranked.slice(0, MAX_GUESSES_PER_CLUSTER)) {
    const genus = m.detector.classes[cls];
    if (!genus) continue;
    if (m.thresholds.specials.includes(genus) && p < m.thresholds.special_raw_score) continue;
    const confidence = calibrate(m, p);
    if (confidence < MIN_VARIANT_CONFIDENCE) continue;
    const observation = validObservation(genus, cls === b.cls ? subtypes(m, b, genus) : { species: [], varieties: [], features: [] });
    if (!observation) continue;
    out.push({ observation, confidence, reasoning: `On-device model: detector score ${pct(p)}.` });
  }
  return out;
}

const obsKey = (o: Observation) => `${o.genus}|${o.species.join(",")}`;

export class OnDeviceClassifier implements Classifier {
  readonly version: string;

  constructor(private readonly modelDir: string, private readonly manifest: ModelManifest) {
    this.version = manifest.modelVersion;
  }

  async classify(input: ClassifierInput): Promise<SceneAnalysis> {
    if (input.photoUris.length === 0) throw new Error("classify() requires at least one photo.");
    const start = Date.now();
    await ensureLoaded(this.modelDir, this.manifest);
    const photos = await analyze(input.photoUris);

    // One cluster per distinct top observation (genus + species) across every photo.
    const byKey = new Map<string, { detections: Detection[]; guesses: Candidate[] }>();
    photos.forEach((photo, photoIndex) => {
      for (const b of photo.boxes) {
        const guesses = boxGuesses(this.manifest, b);
        if (guesses.length === 0) continue;
        const key = obsKey(guesses[0].observation);
        const cluster = byKey.get(key) ?? { detections: [], guesses: [] };
        cluster.detections.push({ photoIndex, box: toBox(b.box) });
        // Keep the guesses of the most confident box of this cluster.
        if (cluster.guesses.length === 0 || guesses[0].confidence > cluster.guesses[0].confidence) cluster.guesses = guesses;
        byKey.set(key, cluster);
      }
    });

    const clusters: VariantCluster[] = [...byKey.values()]
      .sort((a, b) => b.guesses[0].confidence - a.guesses[0].confidence)
      .map((c, i) => ({ letter: String.fromCharCode(65 + (i % 26)), detections: c.detections, guesses: c.guesses }));

    if (__DEV__) {
      const t = photos.map((p) => p.timings);
      console.log("[classifier] on-device timings (ms):", JSON.stringify(t));
    }
    return { clusters, modelVersion: this.version, durationMs: Date.now() - start, shapeResemblance: "" };
  }
}
