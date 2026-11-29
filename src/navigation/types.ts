import type { NavigatorScreenParams } from "@react-navigation/native";

/** The Dex tab is a stack: the bento gallery and sighting detail. */
export type DexStackParamList = {
  DexGallery: undefined;
  SightingDetail: { sightingId: string };
  /** The CloudDex progress overview (split bar → tap). */
  CloudDexOverview: undefined;
};

/** Bottom-bar destinations. */
export type RootTabParamList = {
  DexTab: NavigatorScreenParams<DexStackParamList> | undefined;
  /** `open`: a genus id (or the special-clouds key) to grow open on arrival. */
  GenusTab: { open?: string } | undefined;
  MapTab: undefined;
  CameraTab: undefined;
};
