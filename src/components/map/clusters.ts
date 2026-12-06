import type { Region } from "react-native-maps";
import type { Sighting } from "../../storage/collection";

/** A sighting that actually carries coordinates, so lat/lng are non-null. */
export type LocatedSighting = Sighting & { latitude: number; longitude: number };

export interface SightingCluster {
  /** Stable for a given bucket + membership. */
  key: string;
  latitude: number;
  longitude: number;
  /** Most recent first. */
  sightings: LocatedSighting[];
  /** Photo for the marker: the most recent sighting that has one. */
  coverPhotoUri: string | null;
}

/** Roughly how many marker-widths fit across the visible map. */
const CELLS_ACROSS = 12;

const timeOf = (s: Sighting) => s.observedAt ?? s.createdAt;

/**
 * Screen-space clustering, cheaply: bucket sightings into a lat/lng grid whose
 * cell is ~1/12 of the visible span, so markers that would overlap collapse to
 * one. Cell sizes snap to powers of two so small pans don't reshuffle clusters;
 * they only regroup when the zoom level meaningfully changes.
 */
export function clusterSightings(
  sightings: LocatedSighting[],
  region: Region | null
): SightingCluster[] {
  if (sightings.length === 0) return [];
  const span = (delta: number) =>
    Math.pow(2, Math.round(Math.log2(Math.max(delta, 1e-6) / CELLS_ACROSS)));
  const cellLat = region ? span(region.latitudeDelta) : 1;
  const cellLng = region ? span(region.longitudeDelta) : 1;

  const buckets = new Map<string, LocatedSighting[]>();
  for (const s of sightings) {
    const k = `${Math.floor(s.latitude / cellLat)}:${Math.floor(s.longitude / cellLng)}`;
    const list = buckets.get(k);
    if (list) list.push(s);
    else buckets.set(k, [s]);
  }

  const out: SightingCluster[] = [];
  for (const [bucket, list] of buckets) {
    list.sort((a, b) => timeOf(b) - timeOf(a));
    const lat = list.reduce((t, s) => t + s.latitude, 0) / list.length;
    const lng = list.reduce((t, s) => t + s.longitude, 0) / list.length;
    out.push({
      key: `${bucket}:${list.map((s) => s.id).join(",")}`,
      latitude: list.length === 1 ? list[0].latitude : lat,
      longitude: list.length === 1 ? list[0].longitude : lng,
      sightings: list,
      coverPhotoUri: list.find((s) => s.photoUri)?.photoUri ?? null,
    });
  }
  return out;
}
