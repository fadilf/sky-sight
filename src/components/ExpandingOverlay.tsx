import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Animated, BackHandler } from "react-native";
import { useAppTheme } from "../theme/ThemeProvider";

export interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Seven hard steps instead of a smooth curve, for the 8-bit feel. */
const STEPS = 7;
const stepped = (t: number) => Math.floor(t * STEPS) / STEPS;
const GROW_MS = 320;
const FADE_IN_MS = 160;
const FADE_OUT_MS = 80;

/**
 * Grows from `from` (a tile's frame, relative to the screen container) to fill
 * `size`, stepping the frame and background colour, then fades `children` in.
 * Setting `closing` reverses it and calls `onClosed` at the end. Android back
 * calls `onRequestClose` while the screen is focused. With `reduceMotion` the
 * transitions are instant.
 */
export function ExpandingOverlay({
  from,
  size,
  fromColor,
  closing,
  reduceMotion,
  onRequestClose,
  onClosed,
  accessibilityLabel,
  children,
}: {
  from: Frame;
  size: { w: number; h: number };
  fromColor: string;
  closing: boolean;
  reduceMotion: boolean;
  onRequestClose: () => void;
  onClosed: () => void;
  accessibilityLabel: string;
  children: ReactNode;
}) {
  const { colors } = useAppTheme();
  const grow = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  const fade = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;

  useEffect(() => {
    if (reduceMotion) return;
    Animated.sequence([
      Animated.timing(grow, {
        toValue: 1,
        duration: GROW_MS,
        easing: stepped,
        useNativeDriver: false,
      }),
      Animated.timing(fade, {
        toValue: 1,
        duration: FADE_IN_MS,
        useNativeDriver: false,
      }),
    ]).start();
    // Mount-only: the overlay is remounted for each entry it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!closing) return;
    if (reduceMotion) {
      onClosed();
      return;
    }
    grow.stopAnimation();
    fade.stopAnimation();
    Animated.sequence([
      Animated.timing(fade, {
        toValue: 0,
        duration: FADE_OUT_MS,
        useNativeDriver: false,
      }),
      Animated.timing(grow, {
        toValue: 0,
        duration: GROW_MS,
        easing: stepped,
        useNativeDriver: false,
      }),
    ]).start(({ finished }) => {
      if (finished) onClosed();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closing]);

  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        onRequestClose();
        return true;
      });
      return () => sub.remove();
    }, [onRequestClose]),
  );

  const lerp = (a: number, b: number) =>
    grow.interpolate({ inputRange: [0, 1], outputRange: [a, b] });

  return (
    <Animated.View
      accessibilityViewIsModal
      accessibilityLabel={accessibilityLabel}
      style={{
        position: "absolute",
        zIndex: 5,
        elevation: 8,
        overflow: "hidden",
        borderWidth: 3,
        borderColor: colors.ink,
        left: lerp(from.x, 0),
        top: lerp(from.y, 0),
        width: lerp(from.w, size.w),
        height: lerp(from.h, size.h),
        backgroundColor: grow.interpolate({
          inputRange: [0, 1],
          outputRange: [fromColor, colors.background],
        }),
      }}
    >
      {/* Fixed full size so the page never reflows while the frame grows. */}
      <Animated.View style={{ width: size.w - 6, height: size.h - 6, opacity: fade }}>
        {children}
      </Animated.View>
    </Animated.View>
  );
}

/** Tracks the OS "reduce motion" setting. */
export function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduce).catch(() => {});
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduce);
    return () => sub.remove();
  }, []);
  return reduce;
}
