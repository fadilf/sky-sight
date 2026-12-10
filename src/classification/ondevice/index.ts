import { isOnDeviceSupported } from "../../../modules/sky-sight-ml";
import type { ModelManifest } from "../../models/manifest";
import type { Classifier } from "../types";
import { OnDeviceClassifier } from "./classifier";

export { runSelfTest, type SelfTestResult } from "./selfTest";
export { isOnDeviceSupported };

/** The on-device classifier for a downloaded model folder, or null where the native module is missing (iOS, web). */
export function createOnDeviceClassifier(modelDir: string, manifest: ModelManifest): Classifier | null {
  return isOnDeviceSupported() ? new OnDeviceClassifier(modelDir, manifest) : null;
}
