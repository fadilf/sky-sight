import createIconSet from "@expo/vector-icons/createIconSet";

/**
 * The app's curated subset of Pixelarticons. Keeping the map explicit gives us
 * typed names and avoids coupling UI code to the pack's generated CSS.
 */
const glyphMap = {
  album: 0xea15,
  archive: 0xea53,
  "book-open": 0xeab5,
  camera: 0xeae8,
  check: 0xeb01,
  "checkbox-on": 0xeb03,
  "chevron-down": 0xeb09,
  "chevron-left": 0xeb0b,
  "chevron-up": 0xeb0f,
  clock: 0xeb22,
  close: 0xeb23,
  "cloud-sun": 0xeb26,
  cloud: 0xeb27,
  download: 0xeb5f,
  directions: 0xeb59,
  image: 0xebc1,
  images: 0xebc3,
  "map-pin": 0xebee,
  "more-horizontal": 0xec0e,
  "plus-box": 0xec34,
  "chevron-right": 0xeb0d,
  checkbox: 0xeb05,
  "info-box": 0xebc7,
  minus: 0xec05,
  "warning-diamond": 0xed22,
  eye: 0xeb68,
  flag: 0xeb75,
  gps: 0xeb9a,
  lock: 0xebdf,
  menu: 0xebfa,
  play: 0xec32,
  radio: 0xec43,
  search: 0xec67,
  share: 0xec76,
  trash: 0xecf7,
  trophy: 0xecfb,
  zap: 0xed2b,
  reload: 0xec4c,
  repeat: 0xec4e,
  sparkles: 0xec93,
  target: 0xecca,
  upload: 0xed09,
} as const;

export const PixelIcon = createIconSet(
  glyphMap,
  "PixelartIcons",
  require("pixelarticons/fonts/pixelart-icons-font.ttf")
);

export type PixelIconName = keyof typeof glyphMap;
