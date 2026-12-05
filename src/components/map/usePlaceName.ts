import * as Location from "expo-location";
import { useEffect, useState } from "react";
import { formatCoords } from "../../utils/geo";

const cache = new Map<string, string | null>();

/**
 * Best-effort place name ("Deep Springs") for a coordinate via the device
 * geocoder, falling back to formatted coordinates while loading or when no name
 * is available. Results are cached by ~1 km cell.
 */
export function usePlaceName(
  point: { latitude: number; longitude: number } | null
): string | null {
  const lat = point?.latitude;
  const lng = point?.longitude;
  const key = lat == null || lng == null ? null : `${lat.toFixed(2)},${lng.toFixed(2)}`;
  const [name, setName] = useState<string | null>(() => (key ? cache.get(key) ?? null : null));

  useEffect(() => {
    if (key == null || lat == null || lng == null) {
      setName(null);
      return;
    }
    if (cache.has(key)) {
      setName(cache.get(key) ?? null);
      return;
    }
    setName(null);
    let cancelled = false;
    const timer = setTimeout(() => {
      Location.reverseGeocodeAsync({ latitude: lat, longitude: lng })
        .then((results) => {
          const r = results[0];
          const place = r ? r.city ?? r.district ?? r.subregion ?? r.region ?? null : null;
          cache.set(key, place);
          if (!cancelled) setName(place);
        })
        .catch(() => {
          // Don't cache failures (offline, rate limit) — retry next time.
        });
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [key, lat, lng]);

  if (lat == null || lng == null) return null;
  return name ?? formatCoords(lat, lng);
}
