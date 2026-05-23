import type { GeoPoint } from "../classification/types";

/** EXIF as returned by expo-camera / expo-image-picker (shape varies by OS). */
export type Exif = Record<string, any> | null | undefined;

const toNumber = (value: unknown): number | null => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  // Some encoders return GPS components as [degrees, minutes, seconds].
  if (Array.isArray(value) && value.length === 3) {
    const [d, m, s] = value.map((v) => Number(v));
    if ([d, m, s].every(Number.isFinite)) return d + m / 60 + s / 3600;
  }
  return null;
};

/**
 * Best-effort GPS extraction. EXIF GPS tags are inconsistent across devices —
 * coordinates may already be signed, or stored as magnitudes with separate
 * N/S/E/W reference tags. Returns null when no usable fix is present.
 */
export const parseExifLocation = (exif: Exif): GeoPoint | null => {
  if (!exif) return null;
  const lat = toNumber(exif.GPSLatitude);
  const lng = toNumber(exif.GPSLongitude);
  if (lat === null || lng === null) return null;
  if (lat === 0 && lng === 0) return null; // common "no fix" sentinel

  const latRef = String(exif.GPSLatitudeRef ?? "").toUpperCase();
  const lngRef = String(exif.GPSLongitudeRef ?? "").toUpperCase();
  const signedLat = latRef === "S" ? -Math.abs(lat) : lat;
  const signedLng = lngRef === "W" ? -Math.abs(lng) : lng;
  if (Math.abs(signedLat) > 90 || Math.abs(signedLng) > 180) return null;

  const point: GeoPoint = { latitude: signedLat, longitude: signedLng };
  const altitude = toNumber(exif.GPSAltitude);
  if (altitude !== null) point.altitudeM = altitude;
  return point;
};

/**
 * Parses the capture time from EXIF (DateTimeOriginal, "YYYY:MM:DD HH:MM:SS",
 * interpreted as local time) into epoch milliseconds, or null if absent.
 */
export const parseExifTimestamp = (exif: Exif): number | null => {
  if (!exif) return null;
  const raw =
    exif.DateTimeOriginal ?? exif.DateTimeDigitized ?? exif.DateTime;
  if (typeof raw !== "string") return null;
  const match = raw.match(
    /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/
  );
  if (!match) return null;
  const [, y, mo, d, h, mi, s] = match.map(Number);
  const ms = new Date(y, mo - 1, d, h, mi, s).getTime();
  return Number.isFinite(ms) ? ms : null;
};

/** Median of a list of timestamps (ms), or null when the list is empty. */
export const medianTimestamp = (values: number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round((sorted[mid - 1] + sorted[mid]) / 2)
    : sorted[mid];
};

/** First usable GPS fix across a set of photos' EXIF blocks. */
export const firstExifLocation = (exifs: Exif[]): GeoPoint | null => {
  for (const exif of exifs) {
    const point = parseExifLocation(exif);
    if (point) return point;
  }
  return null;
};
