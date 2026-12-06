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

export interface PredictionRun {
  /** Start of the first forecast hour in the run. */
  from: Date;
  /** END of the last forecast hour in the run (exclusive), i.e. last hour + 1h. */
  to: Date;
  likelihood: Likelihood;
  /** Peak 0–1 score within the run. */
  score: number;
}

export interface CloudPrediction {
  /** Taxonomy genus id — always resolvable via getGenus. */
  genus: string;
  /** Display name from the taxonomy. */
  name: string;
  /** Likelihood of the primary run (the strongest, earliest on ties). */
  likelihood: Likelihood;
  /**
   * The primary contiguous span over which this genus is plausible: from the
   * start of its first hour to the END of its last hour (exclusive). Always a
   * single unbroken run — never widened across gaps. Format with
   * `formatPredictionWindow`.
   */
  window: { from: Date; to: Date };
  /** Plain-language reason, taken from the primary run's peak hour. */
  rationale: string;
  /**
   * Every contiguous run for this genus, chronological (includes the primary
   * one). Only runs that clear the display threshold are listed.
   */
  runs?: PredictionRun[];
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

const HOUR_MS = 3_600_000;

interface Run {
  from: number; // start of first hour (ms)
  to: number; // end of last hour (ms, exclusive)
  score: number;
  rationale: string;
}

export const predictClouds = (forecast: CloudForecast): CloudPrediction[] => {
  // Group per-hour candidates into CONTIGUOUS runs per genus. A genus that shows
  // up at 8 PM and again at 11 AM next day yields two runs rather than one span
  // stretched over the gap (which used to read backwards, e.g. "8 PM – 12 PM").
  const hours = [...forecast.hours].sort(
    (a, b) => a.time.getTime() - b.time.getTime()
  );
  const runs = new Map<string, Run[]>();
  for (const h of hours) {
    const t = h.time.getTime();
    for (const c of candidatesForHour(h)) {
      if (c.score <= 0) continue;
      const list = runs.get(c.genus) ?? [];
      const last = list[list.length - 1];
      // Contiguous when this hour starts where the previous run ended (allow a
      // little slack for irregular timestamps).
      if (last && t - last.to <= HOUR_MS / 2) {
        last.to = t + HOUR_MS;
        if (c.score > last.score) {
          last.score = c.score;
          last.rationale = c.rationale;
        }
      } else {
        list.push({ from: t, to: t + HOUR_MS, score: c.score, rationale: c.rationale });
      }
      runs.set(c.genus, list);
    }
  }

  const tier = (score: number): Likelihood => (score >= LIKELY ? "likely" : "possible");
  const out: CloudPrediction[] = [];
  for (const [genus, list] of runs) {
    const shown = list.filter((r) => r.score >= DROP);
    if (shown.length === 0) continue;
    const g = getGenus(genus);
    if (!g) continue; // stay within the taxonomy trust boundary
    // Primary run: strongest likelihood tier first, then the EARLIEST run in it
    // (a "likely" tonight beats a slightly stronger "likely" tomorrow evening).
    const primary = shown.reduce((best, r) => {
      const bt = tier(best.score);
      const rt = tier(r.score);
      if (bt !== rt) return rt === "likely" ? r : best;
      return best; // same tier → keep the earlier one (list is chronological)
    });
    out.push({
      genus,
      name: g.name,
      likelihood: tier(primary.score),
      window: { from: new Date(primary.from), to: new Date(primary.to) },
      rationale: primary.rationale,
      runs: shown.map((r) => ({
        from: new Date(r.from),
        to: new Date(r.to),
        likelihood: tier(r.score),
        score: r.score,
      })),
    });
  }

  // Likely before possible; within a tier, rarer genera first (more exciting).
  const rarityWeight = (genus: string): number => {
    const g = getGenus(genus);
    return g ? getRarityTier(g.rarity)?.weight ?? 0 : 0;
  };
  return out.sort((a, b) => {
    if (a.likelihood !== b.likelihood) return a.likelihood === "likely" ? -1 : 1;
    const byRarity = rarityWeight(b.genus) - rarityWeight(a.genus);
    if (byRarity !== 0) return byRarity;
    return a.window.from.getTime() - b.window.from.getTime();
  });
};

// ---------------------------------------------------------------------------
// Window labels
// ---------------------------------------------------------------------------

const startOfDay = (d: Date): number =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** Whole local calendar days from `now` to `d` (0 = today, 1 = tomorrow). */
const dayOffset = (d: Date, now: Date): number =>
  Math.round((startOfDay(d) - startOfDay(now)) / 86_400_000);

/** "4 PM", "noon", "midnight", "4:30 PM". */
export const formatClockHour = (d: Date): string => {
  const h = d.getHours();
  const m = d.getMinutes();
  if (m === 0 && h === 0) return "midnight";
  if (m === 0 && h === 12) return "noon";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const mm = m === 0 ? "" : `:${String(m).padStart(2, "0")}`;
  return `${h12}${mm} ${h < 12 ? "AM" : "PM"}`;
};

/** "" for today, "tomorrow", or a short weekday for later days. */
const dayPrefix = (d: Date, now: Date): string => {
  const off = dayOffset(d, now);
  if (off <= 0) return "";
  if (off === 1) return "tomorrow";
  return d.toLocaleDateString([], { weekday: "short" });
};

/**
 * Human label for a prediction window whose `to` is the exclusive END of the
 * last hour. Reads forward in time and names the day when it isn't today:
 *   "4 PM – 3 AM", "8 PM – midnight", "tomorrow 11 AM – 2 PM",
 *   "~noon", "tomorrow ~9 AM", "4 PM – tomorrow 6 PM" (spans > a day-cycle).
 */
export const formatPredictionWindow = (
  window: { from: Date; to: Date },
  now: Date = new Date()
): string => {
  const { from, to } = window;
  const startDay = dayPrefix(from, now);
  const lead = startDay ? `${startDay} ` : "";
  if (to.getTime() - from.getTime() <= HOUR_MS) {
    return `${lead}~${formatClockHour(from)}`;
  }
  const endsAtMidnight = to.getHours() === 0 && to.getMinutes() === 0;
  // The end needs its own day only when it would otherwise read ambiguously:
  // it falls on a later day than the start AND its clock time isn't "before"
  // the start time (e.g. 4 PM → 6 PM next day). "10 PM – 3 AM" or
  // "8 PM – midnight" read naturally as overnight without a prefix.
  const endOnLaterDay = dayOffset(to, now) > dayOffset(from, now);
  const wraps =
    to.getHours() * 60 + to.getMinutes() <
    from.getHours() * 60 + from.getMinutes();
  const endDay =
    endOnLaterDay && !endsAtMidnight && !wraps ? dayPrefix(to, now) : "";
  const tail = endDay ? `${endDay} ` : "";
  return `${lead}${formatClockHour(from)} – ${tail}${formatClockHour(to)}`;
};
