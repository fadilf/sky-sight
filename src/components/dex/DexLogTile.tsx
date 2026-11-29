import { memo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useAppTheme } from "../../theme/ThemeProvider";
import { headingFont } from "../../theme/retro";
import { DexThumbnailImage } from "../DexThumbnailImage";
import { PixelIcon } from "../PixelIcon";
import { Text } from "../RetroText";
import type { LogEntry } from "./dexLog";

const BORDER = 3;
const SHADOW = 3;

/**
 * Square posterized thumbnail with a hard ink shadow, genus badge, optional
 * NEW badge, and a two-line caption underneath.
 */
export const DexLogTile = memo(function DexLogTile({
  entry,
  size,
  onPress,
  register,
}: {
  entry: LogEntry;
  size: number;
  onPress: (id: string) => void;
  /** Receives the photo box view so the gallery can measure it for the expand animation. */
  register?: (id: string, view: View | null) => void;
}) {
  const { colors } = useAppTheme();
  const box = size - SHADOW;
  return (
    <Pressable
      onPress={() => onPress(entry.sighting.id)}
      accessibilityRole="button"
      accessibilityLabel={`${entry.name}${entry.isNew ? ", new to dex" : ""}`}
      style={({ pressed }) => [{ width: size, gap: 6 }, pressed && styles.pressed]}
    >
      <View style={{ width: size, height: size }}>
        {/* Hard shadow drawn as an offset block so it renders on Android too. */}
        <View
          style={{
            position: "absolute",
            left: SHADOW,
            top: SHADOW,
            width: box,
            height: box,
            backgroundColor: colors.ink,
          }}
        />
        <View
          ref={register ? (v) => register(entry.sighting.id, v) : undefined}
          collapsable={false}
          style={{
            width: box,
            height: box,
            borderWidth: BORDER,
            borderColor: colors.ink,
            backgroundColor: colors.panelLight,
            overflow: "hidden",
          }}
        >
          {entry.sighting.photoUri ? (
            <DexThumbnailImage uri={entry.sighting.photoUri} style={StyleSheet.absoluteFill} />
          ) : (
            <View style={styles.placeholder}>
              <PixelIcon name="cloud" size={24} color={colors.muted} />
            </View>
          )}
          <View style={[styles.badge, styles.code, { backgroundColor: colors.ink }]}>
            <Text style={[styles.badgeText, { color: colors.paper }]}>{entry.code}</Text>
          </View>
          {entry.isNew ? (
            <View style={[styles.badge, styles.new, { backgroundColor: colors.green }]}>
              <Text style={[styles.badgeText, { color: colors.ink }]}>NEW</Text>
            </View>
          ) : null}
        </View>
      </View>
      <Text numberOfLines={2} style={[styles.caption, { color: colors.white }]}>
        {entry.name}
      </Text>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  pressed: {
    opacity: 0.85,
    transform: [{ translateX: 2 }, { translateY: 2 }],
  },
  placeholder: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
  },
  badge: {
    position: "absolute",
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  code: { left: 4, bottom: 4 },
  new: { right: 4, top: 4 },
  badgeText: {
    fontFamily: headingFont.fontFamily,
    fontSize: 10,
    lineHeight: 12,
  },
  caption: {
    fontSize: 12,
    lineHeight: 15,
  },
});
