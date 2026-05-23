import { taxonomy, validateObservation } from "../taxonomy";
import type {
  Candidate,
  ClassificationResult,
  Classifier,
  ClassifierInput,
} from "./types";

/**
 * Deterministic stub classifier. Returns plausible candidates without calling
 * any model — useful for building UI and collection flows before the real
 * vision pipeline is wired up. Seeded by photo URI so the same photo always
 * resolves to the same result during dev.
 */
export class StubClassifier implements Classifier {
  readonly version = "stub-0.1.0";

  async classify(input: ClassifierInput): Promise<ClassificationResult> {
    const start = Date.now();
    const seed = hashString(input.photoUris[0] ?? "");
    const genus = taxonomy.genera[seed % taxonomy.genera.length];

    const speciesCandidates = taxonomy.species.filter((s) =>
      s.applies_to_genera.includes(genus.id)
    );
    const varietyCandidates = taxonomy.varieties.filter((v) =>
      v.applies_to_genera.includes(genus.id)
    );

    const candidates: Candidate[] = [
      buildCandidate(
        genus.id,
        speciesCandidates.slice(0, 1).map((s) => s.id),
        varietyCandidates.slice(0, 1).map((v) => v.id),
        0.78
      ),
      buildCandidate(
        genus.id,
        speciesCandidates.slice(1, 2).map((s) => s.id),
        [],
        0.14
      ),
      buildCandidate(
        taxonomy.genera[(seed + 1) % taxonomy.genera.length].id,
        [],
        [],
        0.08
      ),
    ].filter((c) => validateObservation(c.observation).length === 0);

    return {
      candidates,
      bestGuess: candidates[0],
      modelVersion: this.version,
      durationMs: Date.now() - start,
    };
  }
}

const buildCandidate = (
  genus: string,
  species: string[],
  varieties: string[],
  confidence: number
): Candidate => ({
  observation: {
    genus,
    species,
    varieties,
    features: [],
    accessories: [],
  },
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
