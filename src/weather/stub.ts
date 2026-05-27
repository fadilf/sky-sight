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
 * Deterministic, offline weather provider. Returns plausible, repeatable values
 * derived from location + hour so UI (forecast strip, classifier priors) can be
 * built without a network or key — mirrors StubClassifier. Numbers are seeded,
 * not real; never present them as a genuine forecast.
 */
export class StubWeatherProvider implements WeatherProvider {
  readonly version = "stub-weather-0.1.0";

  async getContext(point: GeoPoint, at: Date = new Date()): Promise<WeatherContext> {
    const hour = hourAt(point, at);
    return {
      cloudCoverByLayer: {
        low: hour.cloudCoverByLayer.low,
        mid: hour.cloudCoverByLayer.mid,
        high: hour.cloudCoverByLayer.high,
      },
      capeJkg: hour.capeJkg,
      liftedIndex: hour.liftedIndex,
      surfaceWindKt: 4 + (seed(point, at) % 18),
      sunAltitudeDeg: sunAltitude(at),
    };
  }

  async getForecast(
    point: GeoPoint,
    opts: ForecastOptions = {}
  ): Promise<CloudForecast> {
    const count = opts.hours ?? 48;
    const issuedAt = topOfHour(new Date());
    const hours: CloudForecastHour[] = Array.from({ length: count }, (_, i) => {
      const time = new Date(issuedAt.getTime() + i * 3_600_000);
      return hourAt(point, time);
    });
    return { location: point, issuedAt, hours, modelVersion: this.version };
  }

  tileUrlTemplate(_layer: TileLayer): string | null {
    // The stub serves no tiles — a real provider (OpenWeatherMap, NOAA GOES)
    // returns an XYZ template. The Map tab should treat null as "no overlay".
    return null;
  }
}

/** Build one deterministic forecast hour from location + time. */
const hourAt = (point: GeoPoint, time: Date): CloudForecastHour => {
  const s = seed(point, time);
  const low = (s * 7) % 101;
  const mid = (s * 13) % 101;
  const high = (s * 17) % 101;
  return {
    time,
    cloudCover: Math.max(low, mid, high),
    cloudCoverByLayer: { low, mid, high },
    capeJkg: (s * 11) % 2500,
    liftedIndex: ((s % 12) - 6), // -6..+5
    freezingLevelM: 2000 + ((s * 5) % 3000),
    visibilityM: 5000 + ((s * 3) % 20000),
    relativeHumidity: 30 + (s % 70),
    precipitationMm: high > 80 && low > 60 ? (s % 8) : 0,
  };
};

/** Stable hash of coordinates + the hour bucket. */
const seed = (point: GeoPoint, time: Date): number => {
  const key = `${point.latitude.toFixed(2)},${point.longitude.toFixed(
    2
  )}@${Math.floor(time.getTime() / 3_600_000)}`;
  let h = 0;
  for (let i = 0; i < key.length; i++) {
    h = (h * 31 + key.charCodeAt(i)) >>> 0;
  }
  return h;
};

/** Crude diurnal sun-altitude proxy: 0 at night, ~60° at local midday. */
const sunAltitude = (time: Date): number => {
  const h = time.getHours() + time.getMinutes() / 60;
  return Math.max(0, Math.round(60 * Math.sin(((h - 6) / 12) * Math.PI)));
};

const topOfHour = (d: Date): Date => {
  const out = new Date(d);
  out.setMinutes(0, 0, 0);
  return out;
};
