import { useEffect, useState } from "react";
import { getCollectedKeys } from "../../storage/collection";
import {
  predictClouds,
  weather,
  type CloudForecast,
  type CloudPrediction,
  type GeoPoint,
} from "../../weather";

export type CloudForecastState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error" }
  | {
      status: "ready";
      forecast: CloudForecast;
      predictions: CloudPrediction[];
      /** Taxon keys already in the dex — drives "New" tags. */
      collected: Set<string>;
    };

/** Hours shown by the map's forecast UI ("NEXT 24H"). */
export const FORECAST_HOURS = 24;

// Small in-memory cache so the peek strip and the forecast panel don't both hit
// Open-Meteo for the same spot, and re-entering FORECAST is instant.
const TTL_MS = 15 * 60_000;
const cache = new Map<string, { at: number; forecast: CloudForecast }>();
const keyFor = (p: GeoPoint) => `${p.latitude.toFixed(2)},${p.longitude.toFixed(2)}`;

const loadForecast = async (point: GeoPoint): Promise<CloudForecast> => {
  const key = keyFor(point);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.forecast;
  const forecast = await weather.getForecast(point, { hours: FORECAST_HOURS });
  cache.set(key, { at: Date.now(), forecast });
  return forecast;
};

/**
 * Hourly forecast + genus predictions for a point. Refetches when the point
 * moves (after `debounceMs`, so dragging a pin doesn't spam the API).
 */
export function useCloudForecast(
  point: GeoPoint | null,
  debounceMs = 0
): CloudForecastState {
  const [state, setState] = useState<CloudForecastState>({ status: "idle" });
  const lat = point?.latitude;
  const lng = point?.longitude;

  useEffect(() => {
    if (lat == null || lng == null) {
      setState({ status: "idle" });
      return;
    }
    let cancelled = false;
    setState((s) => (s.status === "ready" ? s : { status: "loading" }));
    const timer = setTimeout(() => {
      if (!cancelled) setState({ status: "loading" });
      (async () => {
        try {
          const [forecast, collected] = await Promise.all([
            loadForecast({ latitude: lat, longitude: lng }),
            getCollectedKeys().catch(() => new Set<string>()),
          ]);
          if (cancelled) return;
          setState({
            status: "ready",
            forecast,
            predictions: predictClouds(forecast),
            collected,
          });
        } catch {
          if (!cancelled) setState({ status: "error" });
        }
      })();
    }, debounceMs);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [lat, lng, debounceMs]);

  return state;
}
