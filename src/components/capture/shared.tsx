/**
 * Small building blocks shared by the capture flow (camera → confirm sheet →
 * analyzing → results → catch) and the observation detail screen. Colors always
 * come from the active palette (useAppTheme) so all colour schemes keep working.
 */
import { Image, type ImageLoadEventData } from "expo-image";
import { useEffect, useState } from "react";
import {
  AccessibilityInfo,
  Pressable,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import type { BoundingBox, WeatherContext } from "../../classification/types";
import { describeObservation, taxonKey, type TaxonInfo } from "../../taxonomy";
import type { Observation, RarityId } from "../../taxonomy/types";
import type { RetroPalette } from "../../theme/retro";
import { headingFont } from "../../theme/retro";
import { useAppTheme } from "../../theme/ThemeProvider";
import { PixelIcon } from "../PixelIcon";
import { Text } from "../RetroText";

/** Most photos fused into one prediction. */
export const MAX_SHOTS = 4;

/** Tracks the OS "reduce motion" setting; animations should stop when true. */
export function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => active && setReduce(v))
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduce);
    return () => {
      active = false;
      sub.remove();
    };
  }, []);
  return reduce;
}

/** Cycling box/badge colour for cluster index 0 → A, 1 → B, … */
export function boxColor(colors: RetroPalette, index: number): string {
  const cycle = [colors.yellow, colors.sky, colors.green, colors.red, colors.paper];
  return cycle[((index % cycle.length) + cycle.length) % cycle.length];
}

/** "Fri, Nov 27 · 4:44 PM" */
export function formatDateTime(ms: number): string {
  const d = new Date(ms);
  const date = d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return `${date} · ${time}`;
}

/** "vlm-google/gemini-3.8-flash-0.3.0" → "gemini-3.8-flash". */
export function prettyModel(version: string): string {
  if (version.startsWith("on-device")) return "on-device model";
  return version
    .replace(/^vlm-/, "")
    .replace(/-\d+\.\d+\.\d+$/, "")
    .replace(/^.*\//, "");
}

export const percent = (confidence: number): string =>
  `${Math.round(confidence * 100)}%`;

/** Rarity tiers worth calling out with the filled "rare" tag tone. */
export const isNotableRarity = (id: RarityId): boolean =>
  id === "rare" || id === "very_rare" || id === "legendary";

/** Components of an observation that are not in `collected` yet. */
export function newTaxaFor(obs: Observation, collected?: Set<string>): TaxonInfo[] {
  if (!collected) return [];
  return describeObservation(obs).filter(
    (t) => !collected.has(taxonKey(t.kind, t.id))
  );
}

/** Chips describing the weather priors, e.g. "Cloud L/M/H 0/51/100%". */
export function weatherChips(context: WeatherContext): string[] {
  const chips: string[] = [];
  const cc = context.cloudCoverByLayer;
  if (cc && (cc.low != null || cc.mid != null || cc.high != null)) {
    chips.push(`Cloud L/M/H ${fmt(cc.low)}/${fmt(cc.mid)}/${fmt(cc.high)}%`);
  }
  if (context.capeJkg != null) chips.push(`CAPE ${Math.round(context.capeJkg)} J/kg`);
  if (context.liftedIndex != null) chips.push(`LI ${context.liftedIndex}`);
  if (context.surfaceWindKt != null) chips.push(`Wind ${Math.round(context.surfaceWindKt)} kt`);
  if (context.sunAltitudeDeg != null) chips.push(`Sun ${Math.round(context.sunAltitudeDeg)}°`);
  return chips;
}

/** Key/value cells for a "conditions at capture" grid. */
export function weatherCells(context: WeatherContext): { k: string; v: string }[] {
  const cells: { k: string; v: string }[] = [];
  const cc = context.cloudCoverByLayer;
  if (cc && (cc.low != null || cc.mid != null || cc.high != null)) {
    cells.push({ k: "CLOUD L/M/H", v: `${fmt(cc.low)} / ${fmt(cc.mid)} / ${fmt(cc.high)}%` });
  }
  if (context.capeJkg != null) cells.push({ k: "CAPE", v: `${Math.round(context.capeJkg)} J/kg` });
  if (context.liftedIndex != null) cells.push({ k: "LIFTED INDEX", v: String(context.liftedIndex) });
  if (context.surfaceWindKt != null) cells.push({ k: "WIND", v: `${Math.round(context.surfaceWindKt)} kt` });
  if (context.sunAltitudeDeg != null) cells.push({ k: "SUN", v: `${Math.round(context.sunAltitudeDeg)}°` });
  return cells;
}

const fmt = (n?: number): string => (n == null ? "–" : String(Math.round(n)));

/** 10-segment confidence meter (or any 0–1 value). */
export function SegmentBar({
  value,
  color,
  segments = 10,
  width = 100,
  height = 8,
  label,
}: {
  value: number;
  color: string;
  segments?: number;
  width?: number;
  height?: number;
  label?: string;
}) {
  const { colors } = useAppTheme();
  const filled = Math.round(Math.max(0, Math.min(1, value)) * segments);
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={label ?? `${Math.round(value * 100)} percent`}
      style={{ flexDirection: "row", gap: 2, width, height }}
    >
      {Array.from({ length: segments }, (_, i) => (
        <View
          key={i}
          style={{ flex: 1, backgroundColor: i < filled ? color : colors.ink }}
        />
      ))}
    </View>
  );
}

/** Small dark label pinned over a photo, e.g. "PHOTO 1 / 2" or "1 / 2 ›". */
export function PhotoTag({
  label,
  style,
}: {
  label: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useAppTheme();
  return (
    <View
      pointerEvents="none"
      style={[
        {
          position: "absolute",
          paddingHorizontal: 6,
          paddingVertical: 2,
          backgroundColor: colors.ink,
        },
        style,
      ]}
    >
      <Text
        style={{
          fontFamily: headingFont.fontFamily,
          fontSize: 10,
          color: colors.paper,
        }}
      >
        {label}
      </Text>
    </View>
  );
}

/** Ghost/outline button matching the mockups' secondary actions. */
export function OutlineButton({
  label,
  onPress,
  style,
  disabled,
  accessibilityLabel,
  tone = "muted",
}: {
  label: string;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  disabled?: boolean;
  accessibilityLabel?: string;
  tone?: "muted" | "paper";
}) {
  const { colors } = useAppTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [
        {
          minHeight: 48,
          paddingHorizontal: 14,
          alignItems: "center",
          justifyContent: "center",
          borderWidth: 3,
          borderColor: colors.panelLight,
          opacity: disabled ? 0.5 : pressed ? 0.7 : 1,
        },
        style,
      ]}
    >
      <Text
        style={{
          fontFamily: headingFont.fontFamily,
          fontSize: 12,
          letterSpacing: 1,
          color: tone === "paper" ? colors.paper : colors.muted,
        }}
      >
        {label.toUpperCase()}
      </Text>
    </Pressable>
  );
}

/** Square checkbox with a 44pt target. */
export function PixelCheckbox({
  checked,
  onToggle,
  label,
  accessibilityLabel,
}: {
  checked: boolean;
  onToggle: () => void;
  label: string;
  accessibilityLabel: string;
}) {
  const { colors } = useAppTheme();
  return (
    <Pressable
      onPress={onToggle}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={accessibilityLabel}
      hitSlop={6}
      style={{ minHeight: 44, minWidth: 44, flexDirection: "row", alignItems: "center", gap: 6 }}
    >
      <View
        style={{
          width: 24,
          height: 24,
          borderWidth: 3,
          borderColor: checked ? colors.ink : colors.panelLight,
          backgroundColor: checked ? colors.yellow : colors.background,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {checked ? <PixelIcon name="check" size={16} color={colors.ink} /> : null}
      </View>
      <Text style={{ fontSize: 12, color: colors.white }}>{label}</Text>
    </Pressable>
  );
}

export interface PhotoBox {
  box: BoundingBox;
  letter?: string;
  color: string;
}

/**
 * A photo filling a fixed frame (cover) with normalized boxes drawn at their
 * true position — the image's natural size (from onLoad) is used to undo the
 * cover crop, so boxes line up even when the photo's aspect differs from the
 * frame. With `focus`, the photo is zoomed and centred toward that box instead
 * (still never leaving empty edges).
 */
export function PhotoWithBoxes({
  uri,
  width,
  height,
  boxes = [],
  focus,
  accessibilityLabel,
}: {
  uri: string;
  width: number;
  height: number;
  boxes?: PhotoBox[];
  focus?: BoundingBox;
  accessibilityLabel?: string;
}) {
  const { colors } = useAppTheme();
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);

  const onLoad = (e: ImageLoadEventData) => {
    const { width: w, height: h } = e.source;
    if (w > 0 && h > 0 && (natural?.w !== w || natural?.h !== h)) setNatural({ w, h });
  };

  // Rendered image rect inside the frame.
  let rect = { left: 0, top: 0, w: width, h: height };
  if (natural) {
    const cover = Math.max(width / natural.w, height / natural.h);
    let scale = cover;
    if (focus && focus.w > 0 && focus.h > 0) {
      // Zoom so the box takes ~70% of the frame, but never more than 3× cover.
      const want = Math.min(
        width / (focus.w * natural.w * 1.4),
        height / (focus.h * natural.h * 1.4)
      );
      scale = Math.min(Math.max(cover, want), cover * 3);
    }
    const w = natural.w * scale;
    const h = natural.h * scale;
    let left = (width - w) / 2;
    let top = (height - h) / 2;
    if (focus) {
      left = width / 2 - (focus.x + focus.w / 2) * w;
      top = height / 2 - (focus.y + focus.h / 2) * h;
      left = Math.min(0, Math.max(width - w, left));
      top = Math.min(0, Math.max(height - h, top));
    }
    rect = { left, top, w, h };
  }

  return (
    <View
      accessible={!!accessibilityLabel}
      accessibilityRole={accessibilityLabel ? "image" : undefined}
      accessibilityLabel={accessibilityLabel}
      style={{ width, height, overflow: "hidden", backgroundColor: colors.panel }}
    >
      <Image
        source={uri}
        onLoad={onLoad}
        contentFit="cover"
        style={{ position: "absolute", left: rect.left, top: rect.top, width: rect.w, height: rect.h }}
      />
      {/* Boxes are only meaningful once the true image rect is known. */}
      {natural
        ? boxes.map((b, i) => (
            <View
              key={i}
              pointerEvents="none"
              style={{
                position: "absolute",
                left: rect.left + b.box.x * rect.w,
                top: rect.top + b.box.y * rect.h,
                width: b.box.w * rect.w,
                height: b.box.h * rect.h,
                borderWidth: 3,
                borderColor: b.color,
              }}
            >
              {b.letter ? (
                <View
                  style={{
                    position: "absolute",
                    left: -3,
                    top: -3,
                    width: 20,
                    height: 20,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: b.color,
                  }}
                >
                  <Text
                    style={{
                      fontFamily: headingFont.fontFamily,
                      fontSize: 11,
                      color: colors.ink,
                    }}
                  >
                    {b.letter}
                  </Text>
                </View>
              ) : null}
            </View>
          ))
        : null}
    </View>
  );
}
