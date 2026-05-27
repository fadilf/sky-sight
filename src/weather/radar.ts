/**
 * Weather-radar tiles for the Map overlay (goal 2).
 *
 * This is a SEPARATE seam from the data WeatherProvider: Open-Meteo is data-only
 * (its tileUrlTemplate returns null), and RainViewer is tile-only. RainViewer is
 * free and KEYLESS for non-commercial use, matching the Open-Meteo ethos and
 * sidestepping the EXPO_PUBLIC_* bundle-extraction risk that keyed tile providers
 * (OpenWeatherMap) carry.
 *
 * RainViewer can't be a synchronous URL template: you must first fetch a frame
 * index to learn the latest radar frame's path, THEN build the XYZ tile URL.
 * Hence the async getLatestRadar(). API shape verified against
 * https://www.rainviewer.com/api/weather-maps-api.html .
 */
const INDEX_URL = "https://api.rainviewer.com/public/weather-maps.json";

// Tile path options (see API docs): size 256, color scheme 2 (Universal Blue),
// smooth=1 (blurred), snow=1 (distinct snow colors). {z}/{x}/{y} stay literal
// for react-native-maps' UrlTile to substitute.
const TILE_SIZE = 256;
const COLOR_SCHEME = 2;
const SMOOTH = 1;
const SNOW = 1;

// RainViewer radar tiles are only generated up to zoom 7; beyond that the map
// over-zooms the last level rather than 404ing.
const MAX_ZOOM = 7;

export interface RadarOverlay {
  /** XYZ template with literal {z}/{x}/{y} for UrlTile to fill in. */
  urlTemplate: string;
  /** Capture time of this radar frame, for an "as of HH:MM" caption. */
  frameTime: Date;
  maxZoom: number;
  tileSize: number;
  attribution: string;
}

interface RadarFrame {
  time: number; // Unix seconds
  path: string; // e.g. "/v2/radar/1700000000"
}

interface WeatherMapsResponse {
  host?: string;
  radar?: {
    past?: RadarFrame[];
    nowcast?: RadarFrame[];
  };
}

/**
 * Fetch the most recent radar frame and return a ready-to-render tile overlay,
 * or null if the index is unreachable or empty (the Map tab treats null as "no
 * overlay" and leaves the toggle off).
 */
export const getLatestRadar = async (): Promise<RadarOverlay | null> => {
  try {
    const res = await fetch(INDEX_URL);
    if (!res.ok) return null;
    const data = (await res.json()) as WeatherMapsResponse;
    const frames = data.radar?.past;
    if (!data.host || !frames?.length) return null;

    // Last entry in `past` is the most recent observed frame.
    const frame = frames[frames.length - 1];
    return {
      urlTemplate: `${data.host}${frame.path}/${TILE_SIZE}/{z}/{x}/{y}/${COLOR_SCHEME}/${SMOOTH}_${SNOW}.png`,
      frameTime: new Date(frame.time * 1000),
      maxZoom: MAX_ZOOM,
      tileSize: TILE_SIZE,
      attribution: "RainViewer",
    };
  } catch {
    return null;
  }
};
