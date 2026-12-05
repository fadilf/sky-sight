import { Pressable } from "react-native";
import Svg, { Path } from "react-native-svg";
import { useAppTheme } from "../../theme/ThemeProvider";
import { PixelIcon } from "../PixelIcon";

/**
 * Pixelarticons glyphs the shared PixelIcon map doesn't include, drawn from
 * the pack's own SVG paths (24x24 grid).
 */
const PATHS = {
  filter:
    "M11 20H13V22H9V12H11V20ZM15 20H13V12H15V20ZM9 12H7V10H9V12ZM17 12H15V10H17V12ZM7 10H5V8H7V10ZM19 10H17V8H19V10ZM21 8H19V4H5V8H3V2H21V8Z",
  "more-vertical":
    "M15 3v2h-2V3zm0 8v2h-2v-2zm0 8v2h-2v-2zM13 1v2h-2V1zm0 8v2h-2V9zm0 8v2h-2v-2zM11 3v2H9V3zm0 8v2H9v-2zm0 8v2H9v-2zm2-14v2h-2V5zm0 8v2h-2v-2zm0 8v2h-2v-2z",
} as const;

export type DexHeaderIcon = keyof typeof PATHS | "search" | "close";

/** 44pt ghost icon button; `active` tints the glyph yellow (e.g. filter on). */
export function DexHeaderButton({
  icon,
  label,
  onPress,
  active,
  expanded,
}: {
  icon: DexHeaderIcon;
  label: string;
  onPress: () => void;
  active?: boolean;
  expanded?: boolean;
}) {
  const { colors } = useAppTheme();
  const color = active ? colors.yellow : colors.paper;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={expanded === undefined ? undefined : { expanded }}
      hitSlop={4}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        alignItems: "center",
        justifyContent: "center",
        opacity: pressed ? 0.7 : 1,
      })}
    >
      {icon === "search" || icon === "close" ? (
        <PixelIcon name={icon} size={22} color={color} />
      ) : (
        <Svg width={22} height={22} viewBox="0 0 24 24">
          <Path d={PATHS[icon]} fill={color} />
        </Svg>
      )}
    </Pressable>
  );
}
