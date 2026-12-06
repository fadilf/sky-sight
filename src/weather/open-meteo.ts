import type {
  CloudForecast,
  CloudForecastHour,
  ForecastOptions,
  GeoPoint,
  TileLayer,
  WeatherContext,
  WeatherProvider,
} from "./types";

/**
 * Real weather data from Open-Meteo (https://open-meteo.com).
 *
 * Free and KEYLESS for non-commercial use — no env var needed, which sidesteps
 * the EXPO_PUBLIC_* bundle-extraction risk that keyed providers have. Global
 * coverage, hourly, up to 16 days ahead.
 *
 * Covers goals 1 (classifier priors) and 3 (forecast). It is data-only and
 * serves no map tiles, so `tileUrlTemplate` returns null — the Map tab must use
 * a tile provider (OpenWeatherMap clouds, NOAA GOES) for goal 2.
 *
 * Variable names verified against https://open-meteo.com/en/docs (SDK 54 era).
 * Note: `lifted_index` is NOT offered by the standard forecast endpoint, so
 * `liftedIndex` is always undefined here; CAPE carries the instability signal.
 *
 * Historical captures: `getContext` routes capture times older than the forecast
 * endpoint's recent-past window to Open-Meteo's Archive (ERA5) endpoint, so an
 * imported photo from weeks ago still resolves real conditions. The archive does
 * NOT carry `cape`/`freezing_level_height`/`visibility` (they return null), so
 * those priors are absent for old captures; cloud-layer cover, wind, humidity,
 * and locally-computed sun elevation still apply. Any capture with no hour within
 * GUARD_MINUTES of it yields null rather than misleading near-but-wrong data.
 */
const BASE_URL = "https://api.open-meteo.com/v1/forecast";
const ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive";

// Reject priors when the nearest available hour is further than this from the
// capture time — better no context than meteorologically wrong context.
const GUARD_MINUTES = 90;
const GUARD_MS = GUARD_MINUTES * 60_000;

// Archive (ERA5) lags real time by ~5 days; within that window the forecast
// endpoint's `past_days` still holds the data (and more variables), so only
// genuinely old captures are routed to the archive.
const ARCHIVE_AFTER_MS = 5 * 86_400_000;

// Requested in this order; mapped positionally out of the response arrays.
const HOURLY_VARS = [
  "cloud_cover",
  "cloud_cover_low",
  "cloud_cover_mid",
  "cloud_cover_high",
  "cape",
  "freezing_level_height",
  "visibility",
  "relative_humidity_2m",
  "wind_speed_10m",
  "precipitation",
] as const;

interface OpenMeteoResponse {
  hourly?: {
    time: string[];
    cloud_cover?: (number | null)[];
    cloud_cover_low?: (number | null)[];
    cloud_cover_mid?: (number | null)[];
    cloud_cover_high?: (number | null)[];
    cape?: (number | null)[];
    freezing_level_height?: (number | null)[];
    visibility?: (number | null)[];
    relative_humidity_2m?: (number | null)[];
    wind_speed_10m?: (number | null)[];
    precipitation?: (number | null)[];
  };
  error?: boolean;
  reason?: string;
}

export class OpenMeteoProvider implements WeatherProvider {
  readonly version = "open-meteo-0.1.0";

  async getContext(
    point: GeoPoint,
    at: Date = new Date()
  ): Promise<WeatherContext | null> {
    const hours = await this.fetchForContextTime(point, at);
    const hour = nearestHour(hours, at);
    if (!hour) return null;

    // Guard: if no hour lands within GUARD_MINUTES of the capture time, the data
    // window doesn't actually cover this photo — return null so the classifier
    // falls back to the photo alone instead of being fed stale priors.
    if (Math.abs(hour.time.getTime() - at.getTime()) > GUARD_MS) {
      if (__DEV__) {
        console.warn(
          `[weather] nearest hour is >${GUARD_MINUTES}min from capture time; skipping priors`
        );
      }
      return null;
    }
    return {
      cloudCoverByLayer: {
        low: hour.cloudCoverByLayer.low,
        mid: hour.cloudCoverByLayer.mid,
        high: hour.cloudCoverByLayer.high,
      },
      capeJkg: hour.capeJkg,
      // liftedIndex intentionally omitted — not available from this endpoint.
      surfaceWindKt: hour.windSpeedKt,
      sunAltitudeDeg: solarElevationDeg(point, at),
    };
  }

  async getForecast(
    point: GeoPoint,
    opts: ForecastOptions = {}
  ): Promise<CloudForecast> {
    const want = opts.hours ?? 48;
    const forecastDays = Math.min(16, Math.max(1, Math.ceil(want / 24)));
    const all = await this.fetchForecast(point, { forecastDays });
    const now = Date.now();
    const hours = all
      .filter((h) => h.time.getTime() >= now - 3_600_000)
      .slice(0, want);
    return {
      location: point,
      issuedAt: new Date(),
      hours,
      modelVersion: this.version,
    };
  }

  tileUrlTemplate(_layer: TileLayer): string | null {
    return null; // data-only provider
  }

  /**
   * Pick the right endpoint for a capture time and fetch a window around it.
   * Recent past / future → forecast endpoint (full variable set). Older than the
   * archive lag → Archive endpoint (a single UTC day, narrow payload).
   */
  private fetchForContextTime(
    point: GeoPoint,
    at: Date
  ): Promise<ParsedHour[]> {
    const ageMs = Date.now() - at.getTime();
    if (ageMs > ARCHIVE_AFTER_MS) {
      return this.fetchArchive(point, at);
    }
    // Size past_days to cover `at` (forecast-only times need just 1).
    const pastDays =
      ageMs > 0 ? Math.min(92, Math.ceil(ageMs / 86_400_000) + 1) : 1;
    return this.fetchForecast(point, { forecastDays: 1, pastDays });
  }

  /** Forecast endpoint (recent past + future). Times parsed as UTC (GMT request). */
  private async fetchForecast(
    point: GeoPoint,
    range: { forecastDays: number; pastDays?: number }
  ): Promise<ParsedHour[]> {
    const params = new URLSearchParams({
      latitude: String(point.latitude),
      longitude: String(point.longitude),
      hourly: HOURLY_VARS.join(","),
      wind_speed_unit: "kn",
      timezone: "GMT",
      forecast_days: String(range.forecastDays),
    });
    if (range.pastDays) params.set("past_days", String(range.pastDays));
    return this.fetchAndParse(`${BASE_URL}?${params.toString()}`);
  }

  /**
   * Archive (ERA5) endpoint for historical captures, requested as the single UTC
   * day containing `at` (24 hourly rows — enough for the nearest-hour match while
   * keeping the payload tiny). cape / freezing level / visibility come back null
   * here and are dropped by `num`; cloud layers, wind and humidity survive.
   */
  private async fetchArchive(
    point: GeoPoint,
    at: Date
  ): Promise<ParsedHour[]> {
    const day = isoDateUTC(at);
    const params = new URLSearchParams({
      latitude: String(point.latitude),
      longitude: String(point.longitude),
      hourly: HOURLY_VARS.join(","),
      wind_speed_unit: "kn",
      timezone: "GMT",
      start_date: day,
      end_date: day,
    });
    return this.fetchAndParse(`${ARCHIVE_URL}?${params.toString()}`);
  }

  /** Shared fetch + error-check + normalise. Both endpoints share the schema. */
  private async fetchAndParse(url: string): Promise<ParsedHour[]> {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Open-Meteo HTTP ${res.status}`);
    }
    const data = (await res.json()) as OpenMeteoResponse;
    if (data.error) {
      throw new Error(`Open-Meteo error: ${data.reason ?? "unknown"}`);
    }
    const h = data.hourly;
    if (!h?.time?.length) return [];

    return h.time.map((t, i) => ({
      time: new Date(`${t}Z`), // GMT response -> UTC instant
      cloudCover: num(h.cloud_cover?.[i]) ?? 0,
      cloudCoverByLayer: {
        low: num(h.cloud_cover_low?.[i]) ?? 0,
        mid: num(h.cloud_cover_mid?.[i]) ?? 0,
        high: num(h.cloud_cover_high?.[i]) ?? 0,
      },
      capeJkg: num(h.cape?.[i]),
      freezingLevelM: num(h.freezing_level_height?.[i]),
      visibilityM: num(h.visibility?.[i]),
      relativeHumidity: num(h.relative_humidity_2m?.[i]),
      windSpeedKt: num(h.wind_speed_10m?.[i]),
      precipitationMm: num(h.precipitation?.[i]),
    }));
  }
}

/** UTC calendar date as YYYY-MM-DD for the archive endpoint's date range. */
const isoDateUTC = (d: Date): string => d.toISOString().slice(0, 10);

/** Internal hourly row — superset of CloudForecastHour plus wind for context. */
type ParsedHour = CloudForecastHour & { windSpeedKt?: number };

const num = (v: number | null | undefined): number | undefined =>
  v == null ? undefined : v;

/** Hour whose timestamp is closest to `at`, or undefined if none. */
const nearestHour = (hours: ParsedHour[], at: Date): ParsedHour | undefined => {
  let best: ParsedHour | undefined;
  let bestDelta = Infinity;
  for (const h of hours) {
    const d = Math.abs(h.time.getTime() - at.getTime());
    if (d < bestDelta) {
      bestDelta = d;
      best = h;
    }
  }
  return best;
};

/**
 * Solar elevation angle (degrees above horizon) for a point and instant, via the
 * NOAA solar-position equations. Open-Meteo doesn't return this. Accurate to
 * ~0.5° — ample for gating twilight special clouds (≤0° = sun below horizon).
 */
export const solarElevationDeg = (point: GeoPoint, at: Date): number => {
  const rad = Math.PI / 180;
  const dayOfYear =
    (Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()) -
      Date.UTC(at.getUTCFullYear(), 0, 0)) /
    86_400_000;
  const utcHours =
    at.getUTCHours() + at.getUTCMinutes() / 60 + at.getUTCSeconds() / 3600;

  // Fractional year (radians).
  const g = ((2 * Math.PI) / 365) * (dayOfYear - 1 + (utcHours - 12) / 24);
  const decl =
    0.006918 -
    0.399912 * Math.cos(g) +
    0.070257 * Math.sin(g) -
    0.006758 * Math.cos(2 * g) +
    0.000907 * Math.sin(2 * g) -
    0.002697 * Math.cos(3 * g) +
    0.00148 * Math.sin(3 * g);
  const eqTime =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(g) -
      0.032077 * Math.sin(g) -
      0.014615 * Math.cos(2 * g) -
      0.040849 * Math.sin(2 * g));

  // True solar time (minutes), then hour angle (degrees).
  const tst = utcHours * 60 + eqTime + 4 * point.longitude;
  const ha = tst / 4 - 180;

  const lat = point.latitude * rad;
  const cosZenith =
    Math.sin(lat) * Math.sin(decl) +
    Math.cos(lat) * Math.cos(decl) * Math.cos(ha * rad);
  const zenith = Math.acos(Math.min(1, Math.max(-1, cosZenith)));
  return Math.round((90 - zenith / rad) * 10) / 10;
};
