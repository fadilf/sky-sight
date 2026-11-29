/**
 * Shared 8-bit building blocks for the redesigned screens (see the design
 * canvas). Everything reads colors from the active palette via useAppTheme so
 * the four color schemes keep working.
 */
import type { ComponentProps, ReactNode } from "react";
import {
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, Pattern, Rect } from "react-native-svg";
import { useAppTheme } from "../theme/ThemeProvider";
import { headingFont, mix } from "../theme/retro";
import { PixelIcon } from "./PixelIcon";
import { Text } from "./RetroText";

export type PixelIconName = ComponentProps<typeof PixelIcon>["name"];

/** Background of app bars: halfway between the page background and a panel. */
export function useHeaderColor(): string {
  const { colors } = useAppTheme();
  return mix(colors.background, colors.panel, 0.4);
}

/** Segmented progress bar, e.g. 28 cells for the CloudDex count. */
export function PixelProgressBar({
  value,
  total,
  segments = 28,
  height = 10,
  color,
  highlightIndex,
  highlightColor,
  accessibilityLabel,
  style,
  cells,
}: {
  /** Explicit per-segment fill (overrides value/total/segments for drawing). */
  cells?: boolean[];
  value: number;
  total: number;
  segments?: number;
  height?: number;
  color?: string;
  /** Segment to draw in `highlightColor` (e.g. the one a new catch filled). */
  highlightIndex?: number;
  highlightColor?: string;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useAppTheme();
  const filled = total > 0 ? Math.round((value / total) * segments) : 0;
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel ?? `${value} of ${total}`}
      accessibilityValue={{ min: 0, max: total, now: value }}
      style={[{ flexDirection: "row", gap: 2, height }, style]}
    >
      {Array.from({ length: cells ? cells.length : segments }, (_, i) => (
        <View
          key={i}
          style={{
            flex: 1,
            backgroundColor:
              i === highlightIndex
                ? highlightColor ?? colors.green
                : (cells ? cells[i] : i < filled)
                  ? color ?? colors.yellow
                  : colors.panel,
          }}
        />
      ))}
    </View>
  );
}

/** Square icon button with a 44pt touch target. */
export function IconButton({
  icon,
  label,
  onPress,
  variant = "ghost",
  size = 22,
  disabled,
}: {
  icon: PixelIconName;
  label: string;
  onPress?: () => void;
  variant?: "ghost" | "panel";
  size?: number;
  disabled?: boolean;
}) {
  const { colors } = useAppTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      style={({ pressed }) => [
        {
          width: 44,
          height: 44,
          alignItems: "center",
          justifyContent: "center",
          opacity: disabled ? 0.4 : pressed ? 0.7 : 1,
        },
        variant === "panel" && {
          backgroundColor: colors.panel,
          borderWidth: 3,
          borderColor: colors.ink,
        },
      ]}
    >
      <PixelIcon name={icon} size={size} color={colors.paper} />
    </Pressable>
  );
}

/**
 * App bar used by the tab screens and pushed screens: Silkscreen title, optional
 * subtitle, right-side actions, optional back button, and optional extra rows
 * (e.g. a progress bar) underneath. Handles the top safe-area inset.
 */
export function ScreenHeader({
  title,
  subtitle,
  right,
  onBack,
  children,
  safeArea = true,
}: {
  title: string;
  subtitle?: ReactNode;
  right?: ReactNode;
  onBack?: () => void;
  children?: ReactNode;
  safeArea?: boolean;
}) {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const bg = useHeaderColor();
  return (
    <View
      style={{
        backgroundColor: bg,
        borderBottomWidth: 3,
        borderBottomColor: colors.ink,
        paddingTop: (safeArea ? insets.top : 0) + 10,
        paddingBottom: children ? 14 : 10,
        paddingLeft: onBack ? 4 : 16,
        paddingRight: 12,
        gap: 10,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        {onBack ? (
          <IconButton icon="chevron-left" label="Back" onPress={onBack} />
        ) : null}
        <View style={{ flex: 1, gap: 4 }}>
          <Text
            accessibilityRole="header"
            numberOfLines={1}
            style={{
              fontFamily: headingFont.fontFamily,
              fontSize: 19,
              letterSpacing: 2,
              color: colors.paper,
            }}
          >
            {title.toUpperCase()}
          </Text>
          {subtitle ? (
            typeof subtitle === "string" ? (
              <Text style={{ fontSize: 12, color: colors.muted }}>{subtitle}</Text>
            ) : (
              subtitle
            )
          ) : null}
        </View>
        {right}
      </View>
      {children ? <View style={{ paddingLeft: onBack ? 12 : 0 }}>{children}</View> : null}
    </View>
  );
}

/** Chunky pixel button: primary = yellow fill, ghost = outline. */
export function PixelButton({
  label,
  onPress,
  variant = "primary",
  disabled,
  icon,
  style,
}: {
  label: string;
  onPress?: () => void;
  variant?: "primary" | "ghost";
  disabled?: boolean;
  icon?: PixelIconName;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useAppTheme();
  const primary = variant === "primary";
  const fg = primary ? colors.ink : colors.muted;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [
        {
          minHeight: 48,
          paddingHorizontal: 16,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          borderWidth: 3,
          borderColor: primary ? colors.ink : colors.panelLight,
          backgroundColor: primary ? colors.yellow : "transparent",
          opacity: disabled ? 0.5 : 1,
        },
        primary && {
          shadowColor: colors.ink,
          shadowOffset: { width: 3, height: 3 },
          shadowOpacity: 1,
          shadowRadius: 0,
          elevation: 4,
        },
        pressed && { transform: [{ translateX: 2 }, { translateY: 2 }] },
        style,
      ]}
    >
      {icon ? <PixelIcon name={icon} size={16} color={fg} /> : null}
      <Text
        style={{
          fontFamily: headingFont.fontFamily,
          fontSize: 13,
          letterSpacing: 1,
          color: fg,
        }}
      >
        {label.toUpperCase()}
      </Text>
    </Pressable>
  );
}

/** "LABEL  3/5  - - - - -" section heading with a dashed rule. */
export function SectionHeading({
  label,
  count,
  style,
}: {
  label: string;
  count?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useAppTheme();
  return (
    <View
      accessibilityRole="header"
      style={[{ flexDirection: "row", alignItems: "center", gap: 10 }, style]}
    >
      <Text
        style={{
          fontFamily: headingFont.fontFamily,
          fontSize: 12,
          letterSpacing: 2,
          color: colors.paper,
        }}
      >
        {label.toUpperCase()}
      </Text>
      {count ? (
        <Text
          style={{
            fontFamily: headingFont.fontFamily,
            fontSize: 12,
            color: colors.yellow,
          }}
        >
          {count}
        </Text>
      ) : null}
      <View
        style={{
          flex: 1,
          height: 0,
          borderTopWidth: 2,
          borderStyle: "dashed",
          borderColor: colors.panelLight,
        }}
      />
    </View>
  );
}

export type TagTone = "new" | "rare" | "muted" | "sky" | "warn";

/** Small label chip: "New to Dex", "Rare", "Common"… */
export function Tag({ label, tone = "muted" }: { label: string; tone?: TagTone }) {
  const { colors } = useAppTheme();
  const filled = tone === "rare" || tone === "sky";
  const color =
    tone === "new"
      ? colors.green
      : tone === "warn"
        ? colors.yellow
        : tone === "muted"
          ? colors.muted
          : colors.sky;
  return (
    <View
      style={{
        alignSelf: "flex-start",
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderWidth: 2,
        borderColor: filled ? color : tone === "muted" ? colors.panelLight : color,
        backgroundColor: filled ? color : "transparent",
      }}
    >
      <Text style={{ fontSize: 11, color: filled ? colors.ink : color }}>{label}</Text>
    </View>
  );
}

/**
 * Checkerboard dither used for "not seen yet" placeholders. Fills its parent;
 * place it inside a View with position relative / overflow hidden.
 */
export function DitherFill({ cell = 4 }: { cell?: number }) {
  const { colors } = useAppTheme();
  const base = mix(colors.background, colors.panel, 0.4);
  return (
    <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
      <Defs>
        <Pattern
          id="dither"
          width={cell * 2}
          height={cell * 2}
          patternUnits="userSpaceOnUse"
        >
          <Rect width={cell * 2} height={cell * 2} fill={base} />
          <Rect width={cell} height={cell} fill={colors.panel} />
          <Rect x={cell} y={cell} width={cell} height={cell} fill={colors.panel} />
        </Pattern>
      </Defs>
      <Rect width="100%" height="100%" fill="url(#dither)" />
    </Svg>
  );
}

/** Panel with the app's 3px ink border and hard 4px shadow. */
export function PixelPanel({
  children,
  style,
  borderColor,
}: {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  borderColor?: string;
}) {
  const { colors } = useAppTheme();
  return (
    <View
      style={[
        {
          backgroundColor: colors.panel,
          borderWidth: 3,
          borderColor: borderColor ?? colors.ink,
          shadowColor: colors.ink,
          shadowOffset: { width: 4, height: 4 },
          shadowOpacity: 1,
          shadowRadius: 0,
          elevation: 5,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}
