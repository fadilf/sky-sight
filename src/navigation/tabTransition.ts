import type {
  BottomTabNavigationOptions,
  BottomTabNavigationProp,
} from "@react-navigation/bottom-tabs";
import type { ParamListBase, RouteProp } from "@react-navigation/native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, Easing, useWindowDimensions } from "react-native";

type TransitionSpec = NonNullable<BottomTabNavigationOptions["transitionSpec"]>;
type SceneStyleInterpolator = NonNullable<BottomTabNavigationOptions["sceneStyleInterpolator"]>;

/** Matches the feel of the stack push used when opening an observation. */
const SLIDE: TransitionSpec = {
  animation: "timing",
  config: { duration: 300, easing: Easing.out(Easing.cubic) },
};

/** For tabs passed over on the way: jump from one side to the other unseen. */
const JUMP: TransitionSpec = { animation: "timing", config: { duration: 0 } };

/**
 * A tab's progress is -1 when it sits left of the active tab, 0 when active and 1 when right of it,
 * so moving to a tab on the right slides it in from the right edge and pushes the old one out left.
 */
function slideBy(width: number): SceneStyleInterpolator {
  return ({ current }) => ({
    sceneStyle: {
      transform: [
        {
          translateX: current.progress.interpolate({
            inputRange: [-1, 0, 1],
            outputRange: [-width, 0, width],
          }),
        },
      ],
    },
  });
}

function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let live = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => live && setReduce(v));
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduce);
    return () => {
      live = false;
      sub.remove();
    };
  }, []);
  return reduce;
}

/**
 * Directional slide between tabs.
 *
 * The tab navigator animates every tab toward its new side at once, so a tab between the old and
 * new ones would sweep across the screen. Those tabs get a zero-length transition instead. Telling
 * them apart needs the previously shown index: the tab bar reports it with `settle` after each render.
 */
export function useTabSlide() {
  const { width } = useWindowDimensions();
  const reduceMotion = useReduceMotion();
  const shown = useRef(0);
  const interpolator = useMemo(() => slideBy(width), [width]);

  const optionsFor = useCallback(
    (
      route: RouteProp<ParamListBase>,
      navigation: BottomTabNavigationProp<ParamListBase>,
    ): BottomTabNavigationOptions => {
      if (reduceMotion) return { animation: "none" };
      const state = navigation.getState();
      const to = state.index;
      const from = shown.current;
      const at = state.routes.findIndex((r) => r.key === route.key);
      const passedOver = at > Math.min(from, to) && at < Math.max(from, to);
      return { sceneStyleInterpolator: interpolator, transitionSpec: passedOver ? JUMP : SLIDE };
    },
    [interpolator, reduceMotion],
  );

  const settle = useCallback((index: number) => {
    shown.current = index;
  }, []);

  return { optionsFor, settle };
}
