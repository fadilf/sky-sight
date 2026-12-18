import type { BottomTabBarProps } from "@react-navigation/bottom-tabs";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Animated, Pressable, StyleSheet, View } from "react-native";
import Svg, { Line, Path } from "react-native-svg";
import { DitherFill } from "../components/pixel";
import { Text } from "../components/RetroText";
import { headingFont } from "../theme/retro";
import { useAppTheme } from "../theme/ThemeProvider";

const NODE = 40; // square stop, border included
const CURSOR = 16;
const PAD_TOP = 8;
const GAP = 4;
const PATH_Y = PAD_TOP + CURSOR + GAP + NODE / 2;

type IconRenderer = (color: string) => ReactNode;

/** Down-pointing pixel arrow, drawn on an 8 px grid. */
function Cursor({ color }: { color: string }) {
  return (
    <Svg width={CURSOR} height={CURSOR} viewBox="0 0 8 8">
      <Path d="M0 0h8v2H0zM1 2h6v2H1zM2 4h4v2H2zM3 6h2v2H3z" fill={color} />
    </Svg>
  );
}

/** Bobs the cursor in two whole-pixel positions, like a sprite, unless motion is reduced. */
function useBob(active: boolean) {
  const y = useRef(new Animated.Value(0)).current;
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduce);
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduce);
    return () => sub.remove();
  }, []);
  useEffect(() => {
    y.setValue(0);
    if (!active || reduce) return;
    const step = (to: number) => Animated.timing(y, { toValue: to, duration: 0, useNativeDriver: true });
    const loop = Animated.loop(
      Animated.sequence([Animated.delay(400), step(-4), Animated.delay(400), step(0)]),
    );
    loop.start();
    return () => loop.stop();
  }, [active, reduce, y]);
  return y;
}

function Stop({
  label,
  icon,
  focused,
  onPress,
  onLongPress,
}: {
  label: string;
  icon: IconRenderer;
  focused: boolean;
  onPress: () => void;
  onLongPress: () => void;
}) {
  const { colors } = useAppTheme();
  const bob = useBob(focused);
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityRole="tab"
      accessibilityState={{ selected: focused }}
      accessibilityLabel={label}
      style={styles.stop}
    >
      <Animated.View style={{ opacity: focused ? 1 : 0, transform: [{ translateY: bob }] }}>
        <Cursor color={colors.yellow} />
      </Animated.View>
      <View style={styles.nodeWrap}>
        {focused && <View style={[styles.nodeShadow, { backgroundColor: colors.ink }]} />}
        <View
          style={[
            styles.node,
            { borderColor: colors.ink, backgroundColor: focused ? colors.yellow : colors.panel },
          ]}
        >
          {icon(focused ? colors.ink : colors.muted)}
        </View>
      </View>
      <Text
        numberOfLines={1}
        style={[
          styles.label,
          { color: focused ? colors.yellow : colors.muted, textShadowColor: colors.ink },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * The app's tab bar, drawn like a platformer world map: each tab is a stop on a dotted path and a
 * bobbing arrow marks the current one. `settle` is told the shown index after every render so the
 * tab transition knows which way the last switch went.
 */
export function WorldMapTabBar({
  state,
  descriptors,
  navigation,
  insets,
  icons,
  settle,
}: BottomTabBarProps & {
  icons: Record<string, IconRenderer>;
  settle: (index: number) => void;
}) {
  const { colors } = useAppTheme();
  const [width, setWidth] = useState(0);

  useEffect(() => {
    settle(state.index);
  }, [settle, state.index]);

  const n = state.routes.length;
  const half = width / n / 2; // first and last stop centres

  return (
    <View
      style={[styles.bar, { borderTopColor: colors.ink, paddingBottom: insets.bottom }]}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
    >
      <DitherFill />
      {width > 0 && (
        <Svg style={styles.path} width={width} height={4} pointerEvents="none">
          <Line
            x1={half}
            x2={width - half}
            y1={2}
            y2={2}
            stroke={colors.yellow}
            strokeWidth={4}
            strokeDasharray="8 8"
          />
        </Svg>
      )}
      <View style={styles.row}>
        {state.routes.map((route, index) => {
          const { options } = descriptors[route.key];
          const label = typeof options.title === "string" ? options.title : route.name;
          const focused = state.index === index;
          return (
            <Stop
              key={route.key}
              label={label}
              icon={icons[route.name] ?? (() => null)}
              focused={focused}
              onPress={() => {
                const event = navigation.emit({
                  type: "tabPress",
                  target: route.key,
                  canPreventDefault: true,
                });
                if (!focused && !event.defaultPrevented) {
                  navigation.navigate(route.name, route.params);
                }
              }}
              onLongPress={() => navigation.emit({ type: "tabLongPress", target: route.key })}
            />
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { borderTopWidth: 4, overflow: "hidden" },
  path: { position: "absolute", left: 0, top: PATH_Y - 2 },
  row: { flexDirection: "row" },
  stop: { flex: 1, alignItems: "center", paddingTop: PAD_TOP, paddingBottom: 10, gap: GAP },
  nodeWrap: { width: NODE, height: NODE },
  nodeShadow: { position: "absolute", left: 4, top: 4, width: NODE, height: NODE },
  node: {
    width: NODE,
    height: NODE,
    borderWidth: 3,
    alignItems: "center",
    justifyContent: "center",
  },
  label: {
    ...headingFont,
    fontSize: 10,
    letterSpacing: 1,
    textTransform: "uppercase",
    textShadowOffset: { width: 2, height: 2 },
    textShadowRadius: 0.01,
  },
});
