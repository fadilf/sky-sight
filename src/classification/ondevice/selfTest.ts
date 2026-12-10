import { analyze, type NativeBox } from "../../../modules/sky-sight-ml";
import type { ModelManifest } from "../../models/manifest";
import { ensureLoaded } from "./classifier";

/** Reference outputs written by ml/export_app_models.py (fixtures.json). */
interface FixtureBox {
  box: [number, number, number, number];
  cls: number;
  score: number;
  species_logits: number[];
}
interface Fixture {
  file: string;
  boxes: FixtureBox[];
}

export interface SelfTestResult {
  photos: number;
  expectedBoxes: number;
  matchedBoxes: number;
  meanIou: number;
  sameGenus: number;
  sameSpecies: number;
  maxScoreDiff: number;
  msPerPhoto: number;
  passed: boolean;
  summary: string;
}

const iou = (a: number[], b: number[]): number => {
  const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
  const iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - ix * iy;
  return u > 0 ? (ix * iy) / u : 0;
};
const argmax = (xs: number[]) => xs.indexOf(Math.max(...xs));

/**
 * Runs the public fixture photos through the phone's pipeline and compares with Python's outputs.
 * `fixtureDir` holds fixtures.json and fixture-*.jpg (file:// URI ending in "/").
 */
export async function runSelfTest(
  modelDir: string,
  manifest: ModelManifest,
  fixtureDir: string,
  readText: (uri: string) => Promise<string>
): Promise<SelfTestResult> {
  await ensureLoaded(modelDir, manifest);
  const fixtures = JSON.parse(await readText(`${fixtureDir}fixtures.json`)) as Fixture[];
  const t0 = Date.now();
  const results = await analyze(fixtures.map((f) => `${fixtureDir}${f.file}`));
  const ms = (Date.now() - t0) / fixtures.length;
  let expected = 0, matched = 0, iouSum = 0, sameGenus = 0, sameSpecies = 0, maxDiff = 0;
  fixtures.forEach((f, i) => {
    const got: NativeBox[] = results[i].boxes;
    for (const e of f.boxes) {
      expected++;
      let best: NativeBox | null = null, bestIou = 0;
      for (const g of got) {
        const v = iou(e.box, g.box);
        if (v > bestIou) { bestIou = v; best = g; }
      }
      if (!best || bestIou < 0.5) continue;
      matched++;
      iouSum += bestIou;
      if (best.cls === e.cls) sameGenus++;
      if (argmax(best.speciesLogits) === argmax(e.species_logits)) sameSpecies++;
      maxDiff = Math.max(maxDiff, Math.abs(best.score - e.score));
    }
  });
  const meanIou = matched ? iouSum / matched : 0;
  const passed = matched === expected && meanIou >= 0.95 && sameGenus === matched && sameSpecies >= matched - 1;
  const summary =
    `${passed ? "PASS" : "CHECK"}: ${matched}/${expected} boxes matched, mean IoU ${meanIou.toFixed(3)}, ` +
    `genus ${sameGenus}/${matched}, species ${sameSpecies}/${matched}, max score Δ ${maxDiff.toFixed(3)}, ` +
    `${Math.round(ms)} ms/photo`;
  return { photos: fixtures.length, expectedBoxes: expected, matchedBoxes: matched, meanIou, sameGenus, sameSpecies, maxScoreDiff: maxDiff, msPerPhoto: ms, passed, summary };
}
