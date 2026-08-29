/** The Dex tab is a stack: the bento gallery and sighting detail. */
export type DexStackParamList = {
  DexGallery: undefined;
  SightingDetail: { sightingId: string };
};

/** Bottom-bar destinations. */
export type RootTabParamList = {
  DexTab: undefined;
  GenusTab: undefined;
  MapTab: undefined;
  CameraTab: undefined;
};
