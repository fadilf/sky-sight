import type { ReactNode } from "react";
import { Pressable, View, type StyleProp, type ViewStyle } from "react-native";
import { useAppTheme } from "../../theme/ThemeProvider";
import { DitherFill } from "../pixel";

export type TileMatch = "none" | "hit" | "dim";

/**
 * A tappable cloud-type tile. Collected tiles are a solid panel with an ink
 * border and hard (unblurred) shadow; uncollected tiles are dithered with a
 * dashed border. `tileRef` receives the face so the screen can measure it for
 * the expand animation.
 */
export function Tile({
  collected,
  label,
  onPress,
  tileRef,
  match = "none",
  style,
  faceStyle,
  children,
}: {
  collected: boolean;
  label: string;
  onPress: () => void;
  tileRef?: (el: View | null) => void;
  match?: TileMatch;
  style?: StyleProp<ViewStyle>;
  faceStyle?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const { colors } = useAppTheme();
  return (
    <View style={[{ opacity: match === "dim" ? 0.35 : 1 }, style]}>
      {collected ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: 3,
            top: 3,
            right: -3,
            bottom: -3,
            backgroundColor: colors.ink,
          }}
        />
      ) : null}
      <Pressable
        ref={tileRef}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={collected ? "Collected" : "Not seen yet"}
        style={({ pressed }) => [
          {
            flex: 1,
            minHeight: 44,
            overflow: "hidden",
            alignItems: "center",
            justifyContent: "center",
            borderWidth: 3,
            borderColor: collected ? colors.ink : colors.panelLight,
            borderStyle: collected ? "solid" : "dashed",
            backgroundColor: collected ? colors.panel : "transparent",
          },
          match === "hit" && { borderColor: colors.yellow, borderStyle: "solid" },
          pressed && { transform: [{ translateX: 2 }, { translateY: 2 }] },
          faceStyle,
        ]}
      >
        {collected ? null : <DitherFill />}
        {children}
      </Pressable>
    </View>
  );
}
