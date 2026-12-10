import type { NavigatorScreenParams } from "@react-navigation/native";

/** The Dex tab is a stack: the bento gallery and sighting detail. */
export type DexStackParamList = {
  DexGallery: undefined;
  SightingDetail: { sightingId: string };
  /** On-device models + optional OpenRouter key. */
  Settings: undefined;
};

/** The Index tab is a stack: the genera chart and the CloudDex overview. */
export type IndexStackParamList = {
  /** `open`: a genus id (or the special-clouds key) to grow open on arrival. */
  IndexHome: { open?: string } | undefined;
  /** The CloudDex progress overview (split bar → tap). */
  CloudDexOverview: undefined;
};

/** Bottom-bar destinations. */
export type RootTabParamList = {
  DexTab: NavigatorScreenParams<DexStackParamList> | undefined;
  GenusTab: NavigatorScreenParams<IndexStackParamList> | undefined;
  MapTab: undefined;
  CameraTab: undefined;
};
