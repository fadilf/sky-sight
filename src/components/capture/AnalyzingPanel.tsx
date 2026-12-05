import { Image } from "expo-image";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Animated,
  Easing,
  ScrollView,
  StyleSheet,
  View,
  type LayoutChangeEvent,
} from "react-native";
import type { WeatherContext } from "../../classification/types";
import { withAlpha, type RetroPalette } from "../../theme/retro";
import { useAppTheme } from "../../theme/ThemeProvider";
import { PixelIcon } from "../PixelIcon";
import { ScreenHeader } from "../pixel";
import { Text } from "../RetroText";
import { OutlineButton, PhotoTag, useReduceMotion, weatherChips } from "./shared";

/** Discrete positions the scan line jumps between (mockup: steps(16)). */
const SCAN_STEPS = 16;
const SCAN_HEIGHT = 8;
const steppedEasing = (t: number) => Math.min(1, Math.floor(t * SCAN_STEPS) / SCAN_STEPS);

export interface AnalyzingPanelProps {
  photoUris: string[];
  /** True when a location was available, so a weather lookup is (or was) attempted. */
  weatherRequested: boolean;
  /** undefined while the lookup runs; null when none was available. */
  context?: WeatherContext | null;
  onCancel: () => void;
}

type StepState = "done" | "active" | "pending" | "skipped";

/** Full-screen "ANALYZING SKY" progress view shown while the classifier runs. */
export function AnalyzingPanel({
  photoUris,
  weatherRequested,
  context,
  onCancel,
}: AnalyzingPanelProps) {
  const { colors } = useAppTheme();
  const s = useMemo(() => createStyles(colors), [colors]);
  const reduceMotion = useReduceMotion();
  const n = photoUris.length;

  const weatherState: StepState = !weatherRequested
    ? "skipped"
    : context === undefined
      ? "active"
      : context === null
        ? "skipped"
        : "done";
  const chips = context ? weatherChips(context) : [];

  return (
    <View style={s.page}>
      <ScreenHeader title="Analyzing sky" />
      <ScrollView contentContainerStyle={s.scroll}>
        <View style={s.photoFrame}>
          {photoUris[0] ? (
            <Image
              source={photoUris[0]}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              accessibilityLabel="Photo being analyzed"
            />
          ) : null}
          <ScanLine color={colors.yellow} ink={colors.ink} disabled={reduceMotion} />
          <PhotoTag label={`PHOTO 1 / ${n}`} style={{ left: 8, bottom: 8 }} />
        </View>

        <View accessibilityLabel="Progress" style={{ gap: 12 }}>
          <Step state="done" label={`${n} photo${n === 1 ? "" : "s"} prepared`} colors={colors} />
          <Step
            state={weatherState}
            label={
              weatherState === "skipped"
                ? weatherRequested
                  ? "Weather at capture · unavailable"
                  : "Weather at capture · skipped"
                : "Weather at capture"
            }
            colors={colors}
            blink={!reduceMotion}
          >
            {chips.length > 0 ? (
              <View style={s.chips}>
                {chips.map((c) => (
                  <View key={c} style={s.chip}>
                    <Text style={s.chipText}>{c}</Text>
                  </View>
                ))}
              </View>
            ) : null}
          </Step>
          <Step
            state={weatherState === "active" ? "pending" : "active"}
            label="Identifying clouds"
            colors={colors}
            blink={!reduceMotion}
          />
          <Step state="pending" label="Checking against the WMO atlas" colors={colors} />
        </View>
      </ScrollView>

      <View style={[s.footer, { paddingBottom: 16 }]}>
        <Text style={s.footNote}>Usually takes a few seconds</Text>
        <OutlineButton
          label="Cancel"
          onPress={onCancel}
          accessibilityLabel="Cancel analysis and return to camera"
        />
      </View>
    </View>
  );
}

function Step({
  state,
  label,
  colors,
  blink = false,
  children,
}: {
  state: StepState;
  label: string;
  colors: RetroPalette;
  blink?: boolean;
  children?: ReactNode;
}) {
  const cursor = useBlink(state === "active" && blink);
  const marker =
    state === "done" ? (
      <View style={[markerBase, { backgroundColor: colors.green }]}>
        <PixelIcon name="check" size={16} color={colors.ink} />
      </View>
    ) : state === "active" ? (
      <View style={[markerBase, { borderWidth: 3, borderColor: colors.yellow }]}>
        <PixelIcon name="play" size={12} color={colors.yellow} />
      </View>
    ) : state === "skipped" ? (
      <View style={[markerBase, { borderWidth: 2, borderColor: colors.panelLight }]}>
        <Text style={{ fontSize: 12, color: colors.muted }}>–</Text>
      </View>
    ) : (
      <View
        style={[markerBase, { borderWidth: 2, borderStyle: "dashed", borderColor: colors.panelLight }]}
      />
    );
  const textColor =
    state === "done" ? colors.white : state === "active" ? colors.yellow : colors.muted;
  const a11yState =
    state === "done" ? "done" : state === "active" ? "in progress" : state === "skipped" ? "skipped" : "pending";
  return (
    <View
      accessible
      accessibilityLabel={`${label}, ${a11yState}`}
      style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}
    >
      {marker}
      <View style={{ flex: 1, gap: 6, paddingTop: 2 }}>
        <Text style={{ fontSize: 14, color: textColor }}>
          {label}
          {state === "active" ? (
            <Text style={{ opacity: cursor ? 1 : 0 }}>_</Text>
          ) : null}
        </Text>
        {children}
      </View>
    </View>
  );
}

const markerBase = {
  width: 22,
  height: 22,
  alignItems: "center" as const,
  justifyContent: "center" as const,
};

/** Toggles every 500 ms while enabled (a stepped, not faded, blink). */
function useBlink(enabled: boolean): boolean {
  const [on, setOn] = useState(true);
  useEffect(() => {
    if (!enabled) {
      setOn(true);
      return;
    }
    const id = setInterval(() => setOn((v) => !v), 500);
    return () => clearInterval(id);
  }, [enabled]);
  return on;
}

/** Yellow bar that steps down and back up the photo; static at top when disabled. */
function ScanLine({ color, ink, disabled }: { color: string; ink: string; disabled: boolean }) {
  const progress = useRef(new Animated.Value(0)).current;
  const [height, setHeight] = useState(0);

  useEffect(() => {
    if (disabled || height <= 0) {
      progress.stopAnimation();
      progress.setValue(0);
      return;
    }
    const leg = (to: number) =>
      Animated.timing(progress, {
        toValue: to,
        duration: 1600,
        easing: steppedEasing,
        useNativeDriver: true,
      });
    const loop = Animated.loop(Animated.sequence([leg(1), leg(0)]));
    loop.start();
    return () => loop.stop();
  }, [disabled, height, progress]);

  const onLayout = (e: LayoutChangeEvent) => setHeight(e.nativeEvent.layout.height);
  const translateY = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, Math.max(0, height - SCAN_HEIGHT)],
  });

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" onLayout={onLayout}>
      {/* Faint scanlines over the photo. */}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: withAlpha(ink, 0.12) }]} />
      <Animated.View
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: 0,
          height: SCAN_HEIGHT,
          backgroundColor: color,
          borderTopWidth: 2,
          borderBottomWidth: 2,
          borderColor: ink,
          transform: [{ translateY }],
        }}
      />
    </View>
  );
}

const createStyles = (c: RetroPalette) =>
  StyleSheet.create({
    page: { ...StyleSheet.absoluteFill, backgroundColor: c.background },
    scroll: { padding: 16, gap: 18, paddingBottom: 120 },
    photoFrame: {
      height: 300,
      borderWidth: 3,
      borderColor: c.ink,
      overflow: "hidden",
      backgroundColor: c.panel,
    },
    chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    chip: { paddingHorizontal: 8, paddingVertical: 2, backgroundColor: c.panel },
    chipText: { fontSize: 12, color: c.white },
    footer: {
      position: "absolute",
      bottom: 0,
      left: 0,
      right: 0,
      paddingHorizontal: 16,
      paddingTop: 12,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      backgroundColor: c.background,
    },
    footNote: { flex: 1, fontSize: 12, color: c.muted },
  });

