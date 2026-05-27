import { getGenus, getRarityTier } from "../taxonomy";
import type { CloudForecast, CloudForecastHour } from "./types";

/**
 * Cloud-formation predictions (goal 3): turn an hourly CloudForecast into a
 * ranked list of WMO genera the user has a chance of seeing.
 *
 * This is a PURE, offline rules engine — no network, deterministic, and every
 * genus it emits is checked against the taxonomy (getGenus) so the output stays
 * inside the same trust boundary as classifier results. Thresholds are named
 * constants up top; tune them there.
 *
 * It reads the forecast variables Open-Meteo already supplies: per-layer cloud
 * cover (mapped to WMO low/mid/high bands), CAPE (instability → convective
 * genera), visibility + humidity (fog/stratus), and precipitation (nimbostratus).
 */

export type Likelihood = "likely" | "possible";

export interface CloudPrediction {
  /** Taxonomy genus id — always resolvable via getGenus. */
  genus: string;
  /** Display name from the taxonomy. */
  name: string;
  likelihood: Likelihood;
  /** Forecast span over which this genus is plausible. */
  window: { from: Date; to: Date };
  /** Plain-language reason, taken from the peak hour. */
  rationale: string;
}

// Cover %: below MIN the layer is ignored; at/above STRONG it's a confident call.
const COVER_MIN = 30;
const COVER_STRONG = 70;
// CAPE (J/kg) instability thresholds.
const CAPE_CU = 800; // fair-weather / towering cumulus
const CAPE_CB = 2200; // thunderstorm potential
// Fog / low-stratus cues.
const VIS_FOG = 1500; // metres
const RH_HIGH = 90; // %
// Score gates.
const DROP = 0.25; // below this, don't surface the genus at all
const LIKELY = 0.55; // at/above this, call it "likely" rather than "possible"

/** Map a cloud-cover percentage to a 0–1 score (20 % → 0, 90 % → 1). */
const coverScore = (cover: number): number =>
  Math.max(0, Math.min(1, (cover - 20) / 70));

interface Candidate {
  genus: string;
  score: number; // 0..1
  rationale: string;
}

/** Candidate genera implied by a single forecast hour. */
const candidatesForHour = (h: CloudForecastHour): Candidate[] => {
  const out: Candidate[] = [];
  const { low, mid, high } = h.cloudCoverByLayer;
  const cape = h.capeJkg ?? 0;
  const vis = h.visibilityM;
  const rh = h.relativeHumidity ?? 0;
  const precip = h.precipitationMm ?? 0;

  // High layer (ice): a veil reads as cirrostratus, wisps as cirrus.
  if (high >= COVER_MIN) {
    out.push(
      high >= COVER_STRONG
        ? {
            genus: "cirrostratus",
            score: coverScore(high),
            rationale: `${Math.round(high)}% high cloud — a milky ice-crystal veil`,
          }
        : {
            genus: "cirrus",
            score: coverScore(high),
            rationale: `${Math.round(high)}% high cloud — wispy ice-crystal streaks`,
          }
    );
  }

  // Mid layer: a humid overcast reads as altostratus, otherwise altocumulus.
  if (mid >= COVER_MIN) {
    out.push(
      mid >= COVER_STRONG && rh >= 70
        ? {
            genus: "altostratus",
            score: coverScore(mid),
            rationale: `${Math.round(mid)}% mid cloud with high humidity — a grey mid-level sheet`,
          }
        : {
            genus: "altocumulus",
            score: coverScore(mid),
            rationale: `${Math.round(mid)}% mid cloud — patches or rolls aloft`,
          }
    );
  }

  // Low layer: fog/calm/humid reads as stratus, otherwise stratocumulus.
  if (low >= COVER_MIN) {
    const poorVis = vis != null && vis < VIS_FOG;
    const foggy = poorVis || rh >= RH_HIGH;
    out.push(
      low >= COVER_STRONG && foggy
        ? {
            genus: "stratus",
            score: coverScore(low),
            rationale: `${Math.round(low)}% low cloud with ${
              poorVis ? "poor visibility" : "high humidity"
            } — a featureless low layer`,
          }
        : {
            genus: "stratocumulus",
            score: coverScore(low),
            rationale: `${Math.round(low)}% low cloud — lumpy low-level cells`,
          }
    );
  }

  // Convection (CAPE): very unstable → cumulonimbus, moderately → cumulus.
  if (cape >= CAPE_CB) {
    out.push({
      genus: "cumulonimbus",
      score: Math.min(1, 0.5 + (cape - CAPE_CB) / 2000),
      rationale: `High instability (CAPE ${Math.round(cape)} J/kg) — thunderstorm potential`,
    });
  } else if (cape >= CAPE_CU) {
    out.push({
      genus: "cumulus",
      score: Math.min(1, 0.35 + (cape - CAPE_CU) / 1800),
      rationale: `Moderate instability (CAPE ${Math.round(cape)} J/kg) — building heap clouds`,
    });
  }

  // Nimbostratus: a thick deck actually producing steady precipitation.
  if (precip >= 0.3 && low >= COVER_STRONG && mid >= 50) {
    out.push({
      genus: "nimbostratus",
      score: Math.min(1, 0.6 + precip / 10),
      rationale: `Steady precipitation (${precip.toFixed(
        1
      )} mm) under a thick deck — rain cloud`,
    });
  }

  return out;
};

interface Agg {
  score: number;
  rationale: string;
  from: number;
  to: number;
}

export const predictClouds = (forecast: CloudForecast): CloudPrediction[] => {
  // Collapse per-hour candidates to one entry per genus: keep the peak score (and
  // its rationale) and widen the window to cover every hour the genus appears.
  const agg = new Map<string, Agg>();
  for (const h of forecast.hours) {
    const t = h.time.getTime();
    for (const c of candidatesForHour(h)) {
      if (c.score <= 0) continue;
      const prev = agg.get(c.genus);
      if (!prev) {
        agg.set(c.genus, { score: c.score, rationale: c.rationale, from: t, to: t });
      } else {
        prev.from = Math.min(prev.from, t);
        prev.to = Math.max(prev.to, t);
        if (c.score > prev.score) {
          prev.score = c.score;
          prev.rationale = c.rationale;
        }
      }
    }
  }

  const out: CloudPrediction[] = [];
  for (const [genus, v] of agg) {
    if (v.score < DROP) continue;
    const g = getGenus(genus);
    if (!g) continue; // stay within the taxonomy trust boundary
    out.push({
      genus,
      name: g.name,
      likelihood: v.score >= LIKELY ? "likely" : "possible",
      window: { from: new Date(v.from), to: new Date(v.to) },
      rationale: v.rationale,
    });
  }

  // Likely before possible; within a tier, rarer genera first (more exciting).
  const rarityWeight = (genus: string): number => {
    const g = getGenus(genus);
    return g ? getRarityTier(g.rarity)?.weight ?? 0 : 0;
  };
  return out.sort((a, b) => {
    if (a.likelihood !== b.likelihood) return a.likelihood === "likely" ? -1 : 1;
    return rarityWeight(b.genus) - rarityWeight(a.genus);
  });
};
