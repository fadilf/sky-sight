/** RainViewer provides the Map's radar. Fetch its frame index before building tile URLs. */
const INDEX_URL = "https://api.rainviewer.com/public/weather-maps.json";

// Tile path options (see API docs): size 256, color scheme 2 (Universal Blue),
// smooth=0 (unblurred — keeps the blocky radar-pixel look that matches the app's
// pixel style), snow=1 (distinct snow colors). {z}/{x}/{y} stay literal
// for react-native-maps' UrlTile to substitute.
const TILE_SIZE = 256;
const COLOR_SCHEME = 2;
const SMOOTH = 0;
const SNOW = 1;

// RainViewer radar tiles are only generated up to zoom 7; beyond that the map
// over-zooms the last level rather than 404ing.
const MAX_ZOOM = 7;

interface RadarFrame {
  time: number; // Unix seconds
  path: string; // e.g. "/v2/radar/1700000000"
}

interface WeatherMapsResponse {
  host?: string;
  radar?: {
    past?: RadarFrame[];
  };
}

/** One past radar frame, ready to render. */
export interface RadarFrameTile {
  /** Capture time of this frame. */
  time: Date;
  /** XYZ template with literal {z}/{x}/{y} for UrlTile to fill in. */
  urlTemplate: string;
}

export interface RadarTimeline {
  /** Past frames, oldest first (RainViewer serves ~2h at 10-minute steps). */
  frames: RadarFrameTile[];
  maxZoom: number;
  tileSize: number;
  attribution: string;
  /** When this index was fetched — frames go stale after ~10 minutes. */
  fetchedAt: Date;
}

const ATTRIBUTION = "RainViewer";

const tileTemplate = (host: string, frame: RadarFrame): string =>
  `${host}${frame.path}/${TILE_SIZE}/{z}/{x}/{y}/${COLOR_SCHEME}/${SMOOTH}_${SNOW}.png`;

/**
 * Fetch every past radar frame (oldest → newest) for an animated scrubber, or
 * null if the index is unreachable or empty. RainViewer's nowcast and
 * satellite layers are discontinued, so only `radar.past` is used.
 */
export const getRadarFrames = async (): Promise<RadarTimeline | null> => {
  try {
    const res = await fetch(INDEX_URL);
    if (!res.ok) return null;
    const data = (await res.json()) as WeatherMapsResponse;
    const host = data.host;
    const past = data.radar?.past;
    if (!host || !past?.length) return null;
    const frames = [...past]
      .sort((a, b) => a.time - b.time)
      .map((f) => ({ time: new Date(f.time * 1000), urlTemplate: tileTemplate(host, f) }));
    return {
      frames,
      maxZoom: MAX_ZOOM,
      tileSize: TILE_SIZE,
      attribution: ATTRIBUTION,
      fetchedAt: new Date(),
    };
  } catch {
    return null;
  }
};
