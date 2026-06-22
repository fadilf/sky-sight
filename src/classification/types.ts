import type { Observation } from "../taxonomy/types";

export interface GeoPoint {
  latitude: number;
  longitude: number;
  altitudeM?: number;
}

export interface WeatherContext {
  cloudCoverByLayer?: {
    low?: number;
    mid?: number;
    high?: number;
  };
  capeJkg?: number;
  liftedIndex?: number;
  surfaceWindKt?: number;
  nearestStationMetar?: string;
  sunAltitudeDeg?: number;
}

export interface ClassifierInput {
  /**
   * One or more photos of the same sky scene. Multiple angles/exposures of the
   * same clouds help the model — they are all sent in a single request and
   * fused into one prediction, NOT classified separately.
   */
  photoUris: string[];
  location?: GeoPoint;
  capturedAt?: Date;
  context?: WeatherContext;
}

/** One ranked taxonomic guess for a single detected cloud. */
export interface Candidate {
  observation: Observation;
  confidence: number;
  reasoning?: string;
}

/**
 * A cloud's location within one photo, as a normalized [0,1] box with a
 * top-left origin (x,y = top-left corner; w,h = size as a fraction of the
 * image). Resolution-independent so it survives resizing/display scaling.
 */
export interface BoundingBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where a clustered cloud was seen: which photo, and its box in that photo. */
export interface Detection {
  /** Index into the request's photoUris (and the sighting's photo positions). */
  photoIndex: number;
  box: BoundingBox;
}

/**
 * One distinct cloud (or group of same-type clouds) found across the scene.
 * The model tags same-type clouds with a shared letter, so a cluster collects
 * every detection of that letter plus its ranked taxonomic guesses.
 */
export interface VariantCluster {
  /** Stable label assigned by the model / parser: "A", "B", … */
  letter: string;
  /** Every box this cluster occupies, across all photos. May be empty. */
  detections: Detection[];
  /**
   * Up to 3 guesses, sorted by confidence (highest first). Every guess clears
   * MIN_VARIANT_CONFIDENCE and passes the WMO taxonomy gate — a cluster with no
   * surviving guess is dropped entirely.
   */
  guesses: Candidate[];
}

export interface SceneAnalysis {
  /** Variant clusters, sorted by top-guess confidence (highest first). */
  clusters: VariantCluster[];
  modelVersion: string;
  durationMs: number;
  /**
   * Scene-level pareidolia: a short phrase for what the sky's shape most
   * resembles (an animal, object, face, …). Always present — the classifier
   * finds the closest resemblance even when it's loose. Whimsical/observational,
   * with no bearing on the taxonomic IDs.
   */
  shapeResemblance: string;
}

/**
 * Confidence floor for accepting a guess. Per the cloud-pipeline spec, only
 * guesses the model is at least this sure of are surfaced; a cluster whose best
 * guess falls below it is not shown.
 */
export const MIN_VARIANT_CONFIDENCE = 0.7;

/** Most guesses to keep per cluster after filtering. */
export const MAX_GUESSES_PER_CLUSTER = 3;

export interface Classifier {
  readonly version: string;
  classify(input: ClassifierInput): Promise<SceneAnalysis>;
}
