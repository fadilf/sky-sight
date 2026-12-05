/**
 * Evaluates data/achievements.json against the collection. Everything is
 * derived from saved sightings; rules that need data the app doesn't store
 * (e.g. the forecast at capture time) are reported as "untracked" rather than
 * silently locked.
 */
import raw from "../../data/achievements.json";
import type { Sighting } from "../storage/collection";
import { allTaxa, getGenus, getSpecies, resolve, taxonKey } from "../taxonomy";
import type { TaxonKind } from "../taxonomy/types";
import { solarElevationDeg } from "../weather/open-meteo";

export type TierId = "bronze" | "silver" | "gold" | "platinum";

type Rule =
  | { type: "observation_count"; min: number }
  | { type: "unique_taxa_count"; min: number }
  | { type: "all_of_kind"; kind: TaxonKind }
  | { type: "all_genera"; ids: string[] }
  | { type: "all_combos"; combos: { genus: string; species: string[] }[] }
  | { type: "specific_genus"; id: string }
  | { type: "observation_match"; genus: string; species?: string[]; features?: string[] }
  | { type: "species_seen"; id: string }
  | { type: "feature_seen"; id: string }
  | { type: "special_seen"; id: string }
  | { type: "sun_altitude_between"; min: number; max: number }
  | { type: string; [key: string]: unknown };

interface AchievementDef {
  id: string;
  name: string;
  description: string;
  tier: TierId;
  rule: Rule;
}

interface AchievementsFile {
  tiers: { id: TierId; label: string; points: number }[];
  achievements: AchievementDef[];
}

const data = raw as unknown as AchievementsFile;

export type MilestoneStatus = "earned" | "locked" | "untracked";

export interface Milestone {
  id: string;
  name: string;
  description: string;
  tier: TierId;
  tierLabel: string;
  status: MilestoneStatus;
  /** Countable progress, when the rule is a "collect N things" rule. */
  progress?: { got: number; total: number; left: string[] };
}

const tierLabel = (id: TierId) => data.tiers.find((t) => t.id === id)?.label ?? id;

const genusName = (id: string) => getGenus(id)?.name ?? id;

const counted = (
  got: number,
  total: number,
  left: string[]
): Pick<Milestone, "status" | "progress"> => ({
  status: got >= total ? "earned" : "locked",
  progress: { got: Math.min(got, total), total, left },
});

export const evaluateMilestones = (
  sightings: Sighting[],
  collected: Set<string>
): Milestone[] =>
  data.achievements.map((a) => {
    const base = {
      id: a.id,
      name: a.name,
      description: a.description,
      tier: a.tier,
      tierLabel: tierLabel(a.tier),
    };
    const has = (kind: TaxonKind, id: string) => collected.has(taxonKey(kind, id));
    const r = a.rule as Rule & Record<string, any>;
    switch (r.type) {
      case "observation_count":
        return { ...base, ...counted(sightings.length, r.min, []) };
      case "unique_taxa_count":
        return { ...base, ...counted(collected.size, r.min, []) };
      case "all_of_kind": {
        const refs = allTaxa.filter((t) => t.kind === r.kind);
        const left = refs.filter((t) => !has(t.kind, t.id)).map((t) => resolve(t)?.name ?? t.id);
        return { ...base, ...counted(refs.length - left.length, refs.length, left) };
      }
      case "all_genera": {
        const ids: string[] = r.ids;
        const left = ids.filter((id) => !has("genus", id)).map(genusName);
        return { ...base, ...counted(ids.length - left.length, ids.length, left) };
      }
      case "all_combos": {
        const combos: { genus: string; species: string[] }[] = r.combos;
        const done = (c: { genus: string; species: string[] }) =>
          sightings.some(
            (s) =>
              s.observation.genus === c.genus &&
              c.species.every((sp) => s.observation.species.includes(sp))
          );
        const left = combos
          .filter((c) => !done(c))
          .map((c) =>
            [genusName(c.genus), ...c.species.map((sp) => (getSpecies(sp)?.name ?? sp).toLowerCase())].join(" ")
          );
        return { ...base, ...counted(combos.length - left.length, combos.length, left) };
      }
      case "specific_genus":
        return { ...base, status: has("genus", r.id) ? "earned" : "locked" };
      case "observation_match": {
        const hit = sightings.some(
          (s) =>
            s.observation.genus === r.genus &&
            (r.species ?? []).every((x: string) => s.observation.species.includes(x)) &&
            (r.features ?? []).every((x: string) => s.observation.features.includes(x))
        );
        return { ...base, status: hit ? "earned" : "locked" };
      }
      case "species_seen":
        return { ...base, status: has("species", r.id) ? "earned" : "locked" };
      case "feature_seen":
        return { ...base, status: has("feature", r.id) ? "earned" : "locked" };
      case "special_seen":
        return { ...base, status: has("special", r.id) ? "earned" : "locked" };
      case "sun_altitude_between": {
        const located = sightings.filter((s) => s.latitude != null && s.longitude != null);
        if (located.length === 0 && sightings.length > 0) {
          // Nothing to compute from yet; still a real, lockable goal.
          return { ...base, status: "locked" };
        }
        const hit = located.some((s) => {
          const elev = solarElevationDeg(
            { latitude: s.latitude as number, longitude: s.longitude as number },
            new Date(s.observedAt ?? s.createdAt)
          );
          return elev >= r.min && elev <= r.max;
        });
        return { ...base, status: hit ? "earned" : "locked" };
      }
      default:
        // e.g. matches_forecast: the forecast at capture time isn't stored.
        return { ...base, status: "untracked" };
    }
  });

/**
 * "Closest to complete": unfinished collect-N goals, nearest first (fewest
 * left, then highest fraction done).
 */
export const closestGoals = (milestones: Milestone[], limit = 3): Milestone[] =>
  milestones
    .filter((m) => m.status === "locked" && !!m.progress && m.progress.total > 1 && m.progress.got < m.progress.total)
    .sort((a, b) => {
      const la = a.progress!.total - a.progress!.got;
      const lb = b.progress!.total - b.progress!.got;
      if (la !== lb) return la - lb;
      return b.progress!.got / b.progress!.total - a.progress!.got / a.progress!.total;
    })
    .slice(0, limit);
