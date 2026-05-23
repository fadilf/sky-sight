/** The Dex tab is a stack: the bento gallery, plus the genus knowledge base. */
export type DexStackParamList = {
  DexGallery: undefined;
  GenusGuide: undefined;
  SightingDetail: { sightingId: string };
};

/** The three bottom-bar destinations. */
export type RootTabParamList = {
  DexTab: undefined;
  MapTab: undefined;
  CameraTab: undefined;
};
