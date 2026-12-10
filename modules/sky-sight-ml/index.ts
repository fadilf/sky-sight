import { requireOptionalNativeModule } from "expo";

/** Preprocessing + decoding settings the native side needs (built from the model manifest). */
export interface NativeModelConfig {
  detInput: number;
  detMean: number[];
  detStd: number[];
  vitInput: number;
  vitMean: number[];
  vitStd: number[];
  scoreThreshold: number;
  nmsIou: number;
  topK: number;
  cropPadding: number;
  /** For each detector class, its index in the head's genus list (−1 if none). */
  genusIndex: number[];
  numGenera: number;
  threads?: number;
}

/** One detected cloud box with the raw outputs of every model. */
export interface NativeBox {
  /** [x0, y0, x1, y1], normalized 0–1, top-left origin, after EXIF rotation. */
  box: [number, number, number, number];
  /** Detector class index (manifest.detector.classes). */
  cls: number;
  /** Detector score (sigmoid) of that class. */
  score: number;
  /** Sigmoid score of every detector class for this box. */
  probs: number[];
  speciesLogits: number[];
  varietyLogits: number[];
  featureLogits: number[];
}

export interface NativePhotoResult {
  width: number;
  height: number;
  boxes: NativeBox[];
  timings: { decode: number; detector: number; backbone: number; head: number };
}

interface SkySightMlNative {
  load(dir: string, configJson: string): Promise<boolean>;
  isLoaded(): Promise<boolean>;
  unload(): Promise<boolean>;
  analyze(photoUris: string[]): Promise<string>;
}

/** null on platforms without the native module (iOS, web, Expo Go). */
const native = requireOptionalNativeModule<SkySightMlNative>("SkySightMl");

export const isOnDeviceSupported = (): boolean => native != null;

export async function loadModels(dir: string, config: NativeModelConfig): Promise<void> {
  if (!native) throw new Error("On-device identification is not available on this platform.");
  await native.load(dir, JSON.stringify(config));
}

export async function isLoaded(): Promise<boolean> {
  return native ? native.isLoaded() : false;
}

export async function unloadModels(): Promise<void> {
  if (native) await native.unload();
}

/** Runs every photo through detector + stage 2. Each photo is analysed independently. */
export async function analyze(photoUris: string[]): Promise<NativePhotoResult[]> {
  if (!native) throw new Error("On-device identification is not available on this platform.");
  const json = await native.analyze(photoUris);
  return (JSON.parse(json) as { photos: NativePhotoResult[] }).photos;
}
