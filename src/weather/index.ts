import { OpenMeteoProvider } from "./open-meteo";
import { StubWeatherProvider } from "./stub";
import type { WeatherProvider } from "./types";

export * from "./types";
export {
  getRadarFrames,
  type RadarFrameTile,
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

/** Open-Meteo by default; use the stub for offline UI work. */
export const weather: WeatherProvider =
  process.env.EXPO_PUBLIC_WEATHER_PROVIDER === "stub"
    ? new StubWeatherProvider()
    : new OpenMeteoProvider();

if (__DEV__) {
  console.log(`[weather] Using ${weather.version}`);
}
