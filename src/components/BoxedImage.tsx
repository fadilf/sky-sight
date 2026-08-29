import { Image } from "expo-image";
import { StyleSheet, View } from "react-native";
import type { BoundingBox } from "../classification/types";
import { pixelFont, RETRO } from "../theme/retro";
import { usePaletteStyleRefresh } from "../theme/ThemeProvider";
import { Text } from "./RetroText";

export interface BoxedImageProps {
  uri: string;
  /** Normalized [0,1] boxes to overlay (top-left origin). */
  boxes: BoundingBox[];
  width: number;
  height: number;
  /** Optional letter drawn in the corner of each box, e.g. the cluster label. */
  label?: string;
  color?: string;
  borderRadius?: number;
  /** Maps to expo-image's contentFit. */
  resizeMode?: "cover" | "contain";
}

/**
 * An image with normalized bounding boxes drawn over it. Boxes are positioned
 * with percentage offsets, so they track the rendered size automatically — no
 * onLayout measuring needed. Used both on the pre-add result cards and in the
 * saved-sighting detail carousel.
 *
 * Uses expo-image rather than RN's <Image>: full-resolution camera photos
 * render BLANK in RN's inline <Image> on Android (the full bitmap exceeds the GL
 * texture limit; even resizeMethod="resize" didn't help here), while expo-image
 * decodes/downsamples reliably.
 */
export function BoxedImage({
  uri,
  boxes,
  width,
  height,
  label,
  color = "#5ad48a",
  borderRadius = 0,
  resizeMode = "cover",
}: BoxedImageProps) {
  usePaletteStyleRefresh(() => { styles = createStyles(); });
  return (
    <View style={{ width, height, backgroundColor: RETRO.panel }}>
      <Image
        source={uri}
        style={{ width, height, borderRadius }}
        contentFit={resizeMode}
      />
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { borderRadius, overflow: "hidden" }]}
      >
        {boxes.map((b, i) => (
          <View
            key={i}
            style={[
              styles.box,
              {
                left: `${b.x * 100}%`,
                top: `${b.y * 100}%`,
                width: `${b.w * 100}%`,
                height: `${b.h * 100}%`,
                borderColor: color,
              },
            ]}
          >
            {label ? (
              <View style={[styles.tag, { backgroundColor: color }]}>
                <Text style={styles.tagText}>{label}</Text>
              </View>
            ) : null}
          </View>
        ))}
      </View>
    </View>
  );
}

const createStyles = () => StyleSheet.create({
  box: {
    position: "absolute",
    borderWidth: 3,
    borderRadius: 1,
  },
  tag: {
    position: "absolute",
    top: -1,
    left: -1,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderTopLeftRadius: 0,
    borderBottomRightRadius: 1,
  },
  tagText: {
    ...pixelFont,
    color: RETRO.ink,
    fontSize: 11,
    fontWeight: "800",
  },
});

let styles = createStyles();
