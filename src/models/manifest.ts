/**
 * The on-device model package description, written by ml/export_app_models.py and published as
 * manifest.json next to the model files (GitHub Release `models-v1` on fadilf/sky-sight).
 */
export interface ManifestFile {
  name: string;
  url: string;
  bytes: number;
  md5: string;
}

export interface ModelManifest {
  version: string;
  /** Recorded on sightings as SceneAnalysis.modelVersion. */
  modelVersion: string;
  /** The model files the app needs. */
  files: ManifestFile[];
  /** Public test photos + reference outputs for the parity self-test (not downloaded by default). */
  fixtures?: ManifestFile[];
  detector: {
    file: string;
    input: number;
    mean: number[];
    std: number[];
    classes: string[];
    score_threshold: number;
    nms_iou: number;
    top_k: number;
  };
  backbone: {
    file: string;
    input: number;
    mean: number[];
    std: number[];
    crop_padding: number;
    feature_dim: number;
  };
  head: {
    file: string;
    genera: string[];
    /** "genus species" pairs, e.g. "cumulus humilis". */
    species: string[];
    varieties: string[];
    features: string[];
  };
  thresholds: {
    confidence_floor: number;
    /** Special clouds (nacreous, noctilucent, …) need at least this raw detector score. */
    special_raw_score: number;
    specials: string[];
    species: number;
    /** Per-label probability thresholds; null = never shown (too unreliable). */
    varieties: Record<string, number | null>;
    features: Record<string, number | null>;
  };
  /** Detector score → probability the genus is right (isotonic, linear interpolation between points). */
  calibration: { scores: number[]; genus_probability: number[] };
}

export const totalBytes = (m: ModelManifest): number =>
  m.files.reduce((sum, f) => sum + f.bytes, 0);
