/**
 * Pure data helpers for the Genera field guide: grouping the user's sightings
 * per genus, deriving which species/varieties/features they've seen, and the
 * label/format bits shared by the chart and the expanded entries.
 * Everything here reads existing data only — no new storage queries.
 */
import type { Sighting } from "../../storage/collection";
import { getGenus, getSpecial, taxonKey, taxonomy } from "../../taxonomy";
import type {
  AltitudeBand,
  AltitudeBandId,
  Composition,
  Genus,
} from "../../taxonomy/types";

/** Entry key for the special-clouds page (genus entries use the genus id). */
export const SPECIAL_KEY = "__special__";

export type EntryKey = string;

export interface GeneraData {
  collected: Set<string>;
  /** Sightings per genus id, most recent first. */
  byGenus: Map<string, Sighting[]>;
  /** Sightings whose genus slot holds a special cloud, most recent first. */
  special: Sighting[];
}

export const EMPTY_DATA: GeneraData = {
  collected: new Set(),
  byGenus: new Map(),
  special: [],
};

/** When the sky was observed; falls back to when it was recorded. */
export const sightingTime = (s: Sighting): number => s.observedAt ?? s.createdAt;

export function buildGeneraData(
  collected: Set<string>,
  sightings: Sighting[],
): GeneraData {
  const sorted = [...sightings].sort((a, b) => sightingTime(b) - sightingTime(a));
  const byGenus = new Map<string, Sighting[]>();
  const special: Sighting[] = [];
  for (const s of sorted) {
    const id = s.observation.genus;
    if (getGenus(id)) {
      const list = byGenus.get(id);
      if (list) list.push(s);
      else byGenus.set(id, [s]);
    } else if (getSpecial(id)) {
      special.push(s);
    }
  }
  return { collected, byGenus, special };
}

export const isGenusCollected = (data: GeneraData, id: string): boolean =>
  data.collected.has(taxonKey("genus", id)) || (data.byGenus.get(id)?.length ?? 0) > 0;

export const collectedSpecialIds = (data: GeneraData): Set<string> => {
  const out = new Set<string>();
  for (const sc of taxonomy.special_clouds) {
    if (data.collected.has(taxonKey("special", sc.id))) out.add(sc.id);
  }
  for (const s of data.special) out.add(s.observation.genus);
  return out;
};

/** Subtype ids seen across a set of sightings, per checklist kind. */
export function seenSubtypes(sightings: Sighting[]) {
  const species = new Set<string>();
  const varieties = new Set<string>();
  const features = new Set<string>();
  for (const s of sightings) {
    s.observation.species.forEach((id) => species.add(id));
    s.observation.varieties.forEach((id) => varieties.add(id));
    s.observation.features.forEach((id) => features.add(id));
  }
  return { species, varieties, features };
}

/** First photo-bearing sighting (list is most-recent first). */
export const heroSighting = (sightings: Sighting[]): Sighting | undefined =>
  sightings.find((s) => !!s.photoUri);

export const getBand = (id: AltitudeBandId): AltitudeBand | undefined =>
  taxonomy.altitude_bands.find((b) => b.id === id);

const km = (m: number): string => {
  const v = m / 1000;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
};

/** "5–13 km" from the band's temperate range. */
export const bandRangeLabel = (band: AltitudeBand | undefined): string =>
  band ? `${km(band.range_m_temperate[0])}–${km(band.range_m_temperate[1])} km` : "";

/** Chip label for a band: "High cloud", …, "Vertical". */
export const bandChipLabel = (band: AltitudeBand | undefined): string => {
  if (!band) return "";
  return band.id === "vertical" ? "Vertical" : `${band.name} cloud`;
};

export const ALTITUDE_SEGMENTS = 13;

/** Which of the 13 one-km segments (0–13 km) the band's temperate range covers. */
export const altitudeSegments = (band: AltitudeBand | undefined): boolean[] => {
  const lo = band ? Math.round(band.range_m_temperate[0] / 1000) : 0;
  const hi = band ? Math.round(band.range_m_temperate[1] / 1000) : 0;
  return Array.from({ length: ALTITUDE_SEGMENTS }, (_, i) => i >= lo && i < hi);
};

export const COMPOSITION_LABEL: Record<Composition, string> = {
  ice_crystals: "Ice crystals",
  water_droplets: "Water droplets",
  water_and_ice: "Water + ice",
};

/** "Nacreous (Polar Stratospheric)" → "Nacreous". */
export const shortSpecialName = (name: string): string =>
  name.replace(/\s*\(.*\)\s*$/, "");

export const generaInBand = (band: AltitudeBandId): Genus[] =>
  taxonomy.genera.filter((g) => g.altitude_band === band);

/**
 * How many of the HIGH/MID/LOW rows a vertical genus spans, counted up from LOW.
 * Cumulonimbus tops out at the tropopause; cumulus stays below the high band.
 */
export const verticalSpan = (genus: Genus): number => (genus.id === "cumulus" ? 2 : 3);

/** Search: does this genus match the (lowercased, trimmed) query? */
export const genusMatches = (genus: Genus, q: string): boolean =>
  genus.name.toLowerCase().includes(q) || genus.abbreviation.toLowerCase() === q;

export const specialMatches = (q: string): boolean =>
  "special clouds".includes(q) ||
  taxonomy.special_clouds.some((s) => s.name.toLowerCase().includes(q));
