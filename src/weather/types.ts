import type { GeoPoint, WeatherContext } from "../classification/types";

/**
 * The weather module is the single producer of meteorological data for the app.
 * It feeds three consumers:
 *   1. the classifier  — `getContext` returns the exact `WeatherContext` shape
 *      that `ClassifierInput.context` expects, so conditions at capture time can
 *      be passed to the model as a prior (cloud layers, instability, sun angle).
 *   2. the "what to expect" UI — `getForecast` returns hourly cloud-relevant
 *      variables to drive a forecast of likely phenomena.
 *   3. the Map tab — `tileUrlTemplate` yields an XYZ overlay URL, or null when a
 *      provider serves no tiles (e.g. the offline stub, or a data-only source).
 *
 * GeoPoint / WeatherContext live in classification/types and are re-exported here
 * so there is one source of truth for the prompt-facing shape. Importing them is
 * type-only and introduces no runtime/circular dependency (classification never
 * imports weather).
 */
export type { GeoPoint, WeatherContext };

export type CloudLayer = "low" | "mid" | "high";

/** One hour of cloud-relevant forecast, normalised across providers. */
export interface CloudForecastHour {
  time: Date;
  /** Total cloud cover, 0–100 %. */
  cloudCover: number;
  /** Per-layer cover, 0–100 %. Maps to WMO altitude bands (low/mid/high genera). */
  cloudCoverByLayer: Record<CloudLayer, number>;
  /** Convective available potential energy (J/kg) — Cb / towering Cu potential. */
  capeJkg?: number;
  /** Lifted index — negative = unstable. */
  liftedIndex?: number;
  /** Freezing level height (m) — ice vs. water cloud cue (cirrus vs. cumulus). */
  freezingLevelM?: number;
  /** Horizontal visibility (m) — fog / low stratus cue. */
  visibilityM?: number;
  /** Relative humidity at 2 m, 0–100 %. */
  relativeHumidity?: number;
  /** Precipitation for the hour (mm) — nimbostratus / cumulonimbus cue. */
  precipitationMm?: number;
}

export interface CloudForecast {
  location: GeoPoint;
  issuedAt: Date;
  hours: CloudForecastHour[];
  modelVersion: string;
}

export interface ForecastOptions {
  /** How many hours ahead to fetch. Default 48. */
  hours?: number;
}

/** Raster layers we can overlay on the Map tab. */
export type TileLayer = "clouds" | "precipitation";

export interface WeatherProvider {
  readonly version: string;

  /**
   * Conditions at a point and time, shaped for the classifier prompt (goal 1).
   * `at` defaults to now. Returns null when no reliable observation exists close
   * enough to `at` (e.g. a capture time outside the available data window) — the
   * caller should then classify on the photo alone rather than pass stale priors.
   */
  getContext(point: GeoPoint, at?: Date): Promise<WeatherContext | null>;

  /**
   * Hourly cloud-relevant forecast for the "what to expect" feature (goal 3).
   */
  getForecast(point: GeoPoint, opts?: ForecastOptions): Promise<CloudForecast>;

  /**
   * XYZ tile-URL template for a map overlay (goal 2), with `{z}/{x}/{y}`
   * placeholders for the map library to substitute — or null if this provider
   * serves no tiles for the requested layer.
   */
  tileUrlTemplate(layer: TileLayer): string | null;
}
