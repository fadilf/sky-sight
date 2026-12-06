import { OpenMeteoProvider } from "./open-meteo";
import { StubWeatherProvider } from "./stub";
import type { WeatherProvider } from "./types";

export * from "./types";
export {
  getLatestRadar,
  getRadarFrames,
  type RadarFrameTile,
  type RadarOverlay,
  type RadarTimeline,
} from "./radar";
export {
  formatClockHour,
  formatPredictionWindow,
  predictClouds,
  type CloudPrediction,
  type Likelihood,
  type PredictionRun,
} from "./predict";

/**
 * Single place to swap weather providers — mirrors src/classification/index.ts.
 *
 * Default is Open-Meteo: free, KEYLESS (non-commercial), global, and covers
 * goals 1 + 3 — per-layer cloud cover, CAPE, freezing level, visibility, up to
 * 16 days. Set EXPO_PUBLIC_WEATHER_PROVIDER=stub to force the offline stub for
 * UI work without network calls.
 *
 * Map tiles (goal 2) come from a separate, tile-serving provider (OpenWeatherMap
 * clouds layer, or NOAA GOES). Open-Meteo is data-only, so its tileUrlTemplate
 * returns null and the Map tab must fall back to a tile provider.
 *
 * SECURITY: any tile/data provider that needs a key inherits the same risk as
 * the classifier — EXPO_PUBLIC_* vars are inlined into the shipped bundle and
 * extractable. Open-Meteo's keyless default sidesteps this; for keyed providers,
 * route through a proxy before release (see classification/index.ts).
 */
export const weather: WeatherProvider =
  process.env.EXPO_PUBLIC_WEATHER_PROVIDER === "stub"
    ? new StubWeatherProvider()
    : new OpenMeteoProvider();

if (__DEV__) {
  console.log(`[weather] Using ${weather.version}`);
}
