import { taxonomy, validateObservation } from "../taxonomy";
import type {
  Candidate,
  Classifier,
  ClassifierInput,
  Detection,
  SceneAnalysis,
  VariantCluster,
} from "./types";

/**
 * Deterministic stub classifier. Returns plausible variant clusters with fake
 * bounding boxes without calling any model — useful for building the multi-cloud
 * UI offline. Seeded by photo URI so the same photos always resolve identically.
 */
export class StubClassifier implements Classifier {
  readonly version = "stub-0.2.0";

  async classify(input: ClassifierInput): Promise<SceneAnalysis> {
    const start = Date.now();
    const numImages = input.photoUris.length;
    const seed = hashString(input.photoUris[0] ?? "");

    // Two clusters seeded off different genera, each boxed in every photo so the
    // detail/result overlays have something to draw.
    const clusters = [
      buildCluster("A", seed, 0.86, boxesFor(numImages, 0.08, 0.12)),
      buildCluster("B", seed + 7, 0.74, boxesFor(numImages, 0.55, 0.5)),
    ].filter((c): c is VariantCluster => c !== null);

    clusters.sort((a, b) => b.guesses[0].confidence - a.guesses[0].confidence);

    return {
      clusters,
      modelVersion: this.version,
      durationMs: Date.now() - start,
      shapeResemblance: SHAPE_PHRASES[seed % SHAPE_PHRASES.length],
    };
  }
}

const SHAPE_PHRASES = [
  "a galleon running before the wind",
  "a sleeping fox curled around its tail",
  "a koi swimming up a waterfall",
  "an old king's tangled beard",
  "a cathedral dissolving into spray",
  "a tortoise carrying the moon",
];

/** A box in each photo, nudged per image so multi-photo scenes look distinct. */
const boxesFor = (numImages: number, x: number, y: number): Detection[] =>
  Array.from({ length: Math.max(numImages, 1) }, (_, i) => ({
    photoIndex: i,
    box: { x: clamp01(x + i * 0.04), y, w: 0.34, h: 0.3 },
  }));

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

function buildCluster(
  letter: string,
  seed: number,
  topConfidence: number,
  detections: Detection[]
): VariantCluster | null {
  const genus = taxonomy.genera[seed % taxonomy.genera.length];
  const species = taxonomy.species
    .filter((s) => s.applies_to_genera.includes(genus.id))
    .slice(0, 1)
    .map((s) => s.id);
  const varieties = taxonomy.varieties
    .filter((v) => v.applies_to_genera.includes(genus.id))
    .slice(0, 1)
    .map((v) => v.id);

  const guesses = [
    buildGuess(genus.id, species, varieties, topConfidence),
    buildGuess(genus.id, species, [], Math.max(0.7, topConfidence - 0.09)),
  ].filter((c) => validateObservation(c.observation).length === 0);

  if (guesses.length === 0) return null;
  return { letter, detections, guesses };
}

const buildGuess = (
  genus: string,
  species: string[],
  varieties: string[],
  confidence: number
): Candidate => ({
  observation: { genus, species, varieties, features: [], accessories: [] },
  confidence,
  reasoning: "Stub classifier — UI placeholder, not a real prediction.",
});

const hashString = (s: string): number => {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = (h * 31 + s.charCodeAt(i)) >>> 0;
  }
  return h;
};
