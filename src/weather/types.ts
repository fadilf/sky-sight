import type { GeoPoint, WeatherContext } from "../classification/types";

/** The classifier and weather providers share the same context types. */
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

export interface WeatherProvider {
  readonly version: string;

  /** Capture-time conditions for the classifier, or null if no nearby hour is available. */
  getContext(point: GeoPoint, at?: Date): Promise<WeatherContext | null>;

  /** Hourly cloud conditions for forecast predictions. */
  getForecast(point: GeoPoint, opts?: ForecastOptions): Promise<CloudForecast>;
}
