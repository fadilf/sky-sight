import {
  Modal,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { RETRO } from "../theme/retro";
import { usePaletteStyleRefresh } from "../theme/ThemeProvider";
import { PixelIcon } from "./PixelIcon";

const MAX_SCALE = 4;
const DOUBLE_TAP_SCALE = 2;

type Props = {
  uri: string | null;
  onClose: () => void;
};

/**
 * Full-screen pinch + pan zoom for a single image, shown in a Modal.
 *
 * Runs entirely on the UI thread via Reanimated worklets (shared values +
 * gesture worklets), so it stays smooth — the earlier RN Animated version drove
 * transforms from the JS thread and stuttered under pinch. Still needs
 * react-native-gesture-handler for the multi-touch pinch, which RN's own
 * ScrollView only zooms on iOS.
 */
export function ZoomableImageViewer({ uri, onClose }: Props) {
  usePaletteStyleRefresh(() => { styles = createStyles(); });
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const savedTranslateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedTranslateY = useSharedValue(0);

  // Animate everything back to the fitted, centered state.
  const springHome = () => {
    "worklet";
    scale.value = withTiming(1);
    savedScale.value = 1;
    translateX.value = withTiming(0);
    savedTranslateX.value = 0;
    translateY.value = withTiming(0);
    savedTranslateY.value = 0;
  };

  // Snap state instantly (no animation) so the next open starts fitted.
  const resetNow = () => {
    scale.value = 1;
    savedScale.value = 1;
    translateX.value = 0;
    savedTranslateX.value = 0;
    translateY.value = 0;
    savedTranslateY.value = 0;
  };

  const handleClose = () => {
    resetNow();
    onClose();
  };

  const pinch = Gesture.Pinch()
    .onUpdate((e) => {
      // Allow a little under 1x for rubber-band feel; clamped on end.
      scale.value = Math.min(MAX_SCALE, Math.max(0.5, savedScale.value * e.scale));
    })
    .onEnd(() => {
      if (scale.value < 1) {
        springHome();
      } else {
        savedScale.value = scale.value;
      }
    });

  const pan = Gesture.Pan()
    .averageTouches(true)
    .onUpdate((e) => {
      // Only pan once zoomed in — at 1x a drag would just reveal black bars.
      if (savedScale.value <= 1) return;
      translateX.value = savedTranslateX.value + e.translationX;
      translateY.value = savedTranslateY.value + e.translationY;
    })
    .onEnd(() => {
      savedTranslateX.value = translateX.value;
      savedTranslateY.value = translateY.value;
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .maxDuration(250)
    .onEnd(() => {
      if (savedScale.value > 1) {
        springHome();
      } else {
        scale.value = withTiming(DOUBLE_TAP_SCALE);
        savedScale.value = DOUBLE_TAP_SCALE;
      }
    });

  const composed = Gesture.Simultaneous(pinch, pan, doubleTap);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value },
    ],
  }));

  return (
    <Modal
      visible={uri !== null}
      transparent
      animationType="fade"
      onRequestClose={handleClose}
      statusBarTranslucent
    >
      <GestureHandlerRootView style={styles.backdrop}>
        <GestureDetector gesture={composed}>
          <View style={styles.gestureArea}>
            {uri ? (
              <Animated.Image
                source={{ uri }}
                style={[{ width, height }, animatedStyle]}
                resizeMode="contain"
              />
            ) : null}
          </View>
        </GestureDetector>

        <Pressable
          onPress={handleClose}
          style={[styles.closeButton, { top: insets.top + 8 }]}
          hitSlop={12}
        >
          <PixelIcon name="close" size={24} color={RETRO.paper} />
        </Pressable>
      </GestureHandlerRootView>
    </Modal>
  );
}

const createStyles = () => StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "#000",
  },
  gestureArea: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  closeButton: {
    position: "absolute",
    right: 16,
    width: 40,
    height: 40,
    borderRadius: 1,
    borderWidth: 3,
    borderColor: RETRO.paper,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.5)",
  },
});

let styles = createStyles();
