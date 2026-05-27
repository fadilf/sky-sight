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

export interface Candidate {
  observation: Observation;
  confidence: number;
  reasoning?: string;
}

export interface ClassificationResult {
  candidates: Candidate[];
  bestGuess: Candidate;
  modelVersion: string;
  durationMs: number;
  /**
   * Scene-level pareidolia: a short phrase for what the cloud's shape most
   * resembles (an animal, object, face, …). Always present — the classifier
   * finds the closest resemblance even when it's loose. Whimsical/observational,
   * with no bearing on the taxonomic ID.
   */
  shapeResemblance: string;
}

export interface Classifier {
  readonly version: string;
  classify(input: ClassifierInput): Promise<ClassificationResult>;
}
