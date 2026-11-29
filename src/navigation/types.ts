import type { NavigatorScreenParams } from "@react-navigation/native";

/** The Dex tab is a stack: the bento gallery and sighting detail. */
export type DexStackParamList = {
  DexGallery: undefined;
  SightingDetail: { sightingId: string };
};

/** Bottom-bar destinations. */
export type RootTabParamList = {
  DexTab: NavigatorScreenParams<DexStackParamList> | undefined;
  GenusTab: undefined;
  MapTab: undefined;
  CameraTab: undefined;
};
