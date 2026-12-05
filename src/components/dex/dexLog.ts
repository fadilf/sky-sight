/**
 * Pure helpers for the Dex "field log": day grouping, first-catch (NEW)
 * detection, genus badges and altitude-band filtering. No React here so the
 * screen can compute everything once per load inside a useMemo.
 */
import {
  formatObservation,
  getGenus,
  getSpecial,
  observationToTaxa,
  taxonKey,
} from "../../taxonomy";
import type { AltitudeBandId } from "../../taxonomy/types";
import type { Sighting } from "../../storage/collection";

export type BandFilter = "all" | AltitudeBandId | "special";

export const BAND_FILTERS: { id: BandFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "high", label: "High" },
  { id: "mid", label: "Mid" },
  { id: "low", label: "Low" },
  { id: "vertical", label: "Vertical" },
  { id: "special", label: "Special" },
];

export interface LogEntry {
  sighting: Sighting;
  /** formatObservation() of the accepted guess. */
  name: string;
  /** Lower-cased name, for search. */
  searchName: string;
  /** Badge text: genus abbreviation ("Ci") or "Sp" for special clouds. */
  code: string;
  band: AltitudeBandId | "special" | null;
  /** First time at least one of this sighting's taxa entered the dex. */
  isNew: boolean;
  /** Display time: observedAt, falling back to createdAt. */
  ts: number;
}

export interface LogSection {
  key: string;
  label: string;
  count: number;
  /** Rows of up to `columns` entries each (one virtualized list item per row). */
  data: LogEntry[][];
}

const badgeFor = (genusId: string): string => {
  const genus = getGenus(genusId);
  if (genus) return genus.abbreviation;
  if (getSpecial(genusId)) return "Sp";
  return genusId.slice(0, 2).replace(/^./, (c) => c.toUpperCase()) || "?";
};

const bandFor = (genusId: string): LogEntry["band"] => {
  const genus = getGenus(genusId);
  if (genus) return genus.altitude_band;
  if (getSpecial(genusId)) return "special";
  return null;
};

/**
 * Builds one LogEntry per sighting, newest first. A sighting is NEW when it is
 * the earliest-recorded (by createdAt, i.e. when it entered the dex) sighting
 * for at least one of its taxa. O(n · taxa-per-sighting).
 */
export function buildEntries(sightings: Sighting[]): LogEntry[] {
  const chronological = [...sightings].sort(
    (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)
  );
  const seen = new Set<string>();
  const newIds = new Set<string>();
  for (const s of chronological) {
    for (const ref of observationToTaxa(s.observation)) {
      const key = taxonKey(ref.kind, ref.id);
      if (!seen.has(key)) {
        seen.add(key);
        newIds.add(s.id);
      }
    }
  }

  return sightings
    .map((sighting): LogEntry => {
      const name = formatObservation(sighting.observation);
      return {
        sighting,
        name,
        searchName: name.toLowerCase(),
        code: badgeFor(sighting.observation.genus),
        band: bandFor(sighting.observation.genus),
        isNew: newIds.has(sighting.id),
        ts: sighting.observedAt ?? sighting.createdAt,
      };
    })
    .sort((a, b) => b.ts - a.ts || b.sighting.id.localeCompare(a.sighting.id));
}

export function filterEntries(
  entries: LogEntry[],
  query: string,
  band: BandFilter
): LogEntry[] {
  const q = query.trim().toLowerCase();
  if (!q && band === "all") return entries;
  return entries.filter(
    (e) =>
      (band === "all" || e.band === band) && (!q || e.searchName.includes(q))
  );
}

const MONTHS = [
  "JAN", "FEB", "MAR", "APR", "MAY", "JUN",
  "JUL", "AUG", "SEP", "OCT", "NOV", "DEC",
];

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/** "TODAY" / "YESTERDAY" / "NOV 26" (with year when not the current one). */
function dayLabel(d: Date, now: Date): string {
  if (dayKey(d) === dayKey(now)) return "TODAY";
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (dayKey(d) === dayKey(yesterday)) return "YESTERDAY";
  const base = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return d.getFullYear() === now.getFullYear() ? base : `${base} ${d.getFullYear()}`;
}

/** Groups newest-first entries into local-calendar-day sections of grid rows. */
export function groupByDay(
  entries: LogEntry[],
  columns = 3,
  now = new Date()
): LogSection[] {
  const sections: LogSection[] = [];
  let current: { key: string; label: string; items: LogEntry[] } | null = null;
  const flush = () => {
    if (!current) return;
    const rows: LogEntry[][] = [];
    for (let i = 0; i < current.items.length; i += columns) {
      rows.push(current.items.slice(i, i + columns));
    }
    sections.push({
      key: current.key,
      label: current.label,
      count: current.items.length,
      data: rows,
    });
  };
  for (const entry of entries) {
    const d = new Date(entry.ts);
    const key = dayKey(d);
    if (!current || current.key !== key) {
      flush();
      current = { key, label: dayLabel(d, now), items: [] };
    }
    current.items.push(entry);
  }
  flush();
  return sections;
}

export const pluralSightings = (n: number) =>
  `${n} sighting${n === 1 ? "" : "s"}`;
