import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, View, type DimensionValue, type StyleProp, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAppTheme } from "../../theme/ThemeProvider";
import { mix } from "../../theme/retro";
import { useReduceMotion } from "../capture/shared";
import { DitherFill } from "../pixel";
import { PixelIcon, type PixelIconName } from "../PixelIcon";
import { Text } from "../RetroText";
import { Button } from "./Button";
import { BORDER, hardShadow, headingText, TYPE } from "./tokens";

/** Inline message. `destructive` for failures; `action` for a retry or similar button. */
export function Alert({
  title,
  description,
  variant = "default",
  icon,
  action,
}: {
  title?: string;
  description: string;
  variant?: "default" | "destructive";
  icon?: PixelIconName;
  action?: { label: string; onPress: () => void };
}) {
  const { colors } = useAppTheme();
  const bad = variant === "destructive";
  const accent = bad ? mix(colors.red, colors.white, 0.3) : colors.paper;
  return (
    <View
      accessibilityRole={bad ? "alert" : "summary"}
      style={{ flexDirection: "row", alignItems: action && !title ? "center" : "flex-start", gap: 12, padding: 14, borderWidth: bad ? BORDER : 2, borderStyle: bad ? "solid" : "dashed", borderColor: bad ? colors.red : colors.panelLight }}
    >
      <PixelIcon name={icon ?? (bad ? "warning-diamond" : "info-box")} size={20} color={accent} />
      <View style={{ flex: 1, gap: 6 }}>
        {title ? <Text style={headingText(TYPE.small, accent)}>{title}</Text> : null}
        <Text style={{ fontSize: TYPE.body, lineHeight: 22, color: colors.muted }}>{description}</Text>
      </View>
      {action ? <Button label={action.label} variant="outline" size="sm" onPress={action.onPress} /> : null}
    </View>
  );
}

/** Dithered placeholder that blinks while content loads (still when Reduce Motion is on). */
export function Skeleton({ width = "100%", height, style }: { width?: DimensionValue; height: number; style?: StyleProp<ViewStyle> }) {
  const reduceMotion = useReduceMotion();
  const opacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduceMotion) {
      opacity.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.55, duration: 0, delay: 600, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 1, duration: 0, delay: 600, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [reduceMotion, opacity]);
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[{ width, height, overflow: "hidden", opacity }, style]}
    >
      <DitherFill />
    </Animated.View>
  );
}

export type ToastOptions = {
  title: string;
  description?: string;
  variant?: "default" | "success" | "error";
  icon?: PixelIconName;
  action?: { label: string; onPress: () => void };
  /** Milliseconds; 0 keeps it until dismissed. */
  duration?: number;
};

type ToastItem = ToastOptions & { id: number };
const ToastContext = createContext<((t: ToastOptions) => void) | null>(null);

/** Shows short, auto-dismissing messages above the tab bar. Wrap the app once. */
export function ToastProvider({ children, bottomOffset = 84 }: { children: ReactNode; bottomOffset?: number }) {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const dismiss = useCallback((id: number) => setItems((all) => all.filter((t) => t.id !== id)), []);
  const show = useCallback((t: ToastOptions) => {
    const id = nextId.current++;
    setItems((all) => [...all.slice(-2), { ...t, id }]);
    const ms = t.duration ?? 3500;
    if (ms > 0) setTimeout(() => dismiss(id), ms);
  }, [dismiss]);

  return (
    <ToastContext.Provider value={show}>
      {children}
      <View pointerEvents="box-none" style={{ position: "absolute", left: 16, right: 16, bottom: insets.bottom + bottomOffset, gap: 12 }}>
        {items.map((t) => {
          const tone = t.variant === "success" ? colors.green : t.variant === "error" ? colors.red : colors.panelLight;
          return (
            <View
              key={t.id}
              accessibilityRole={t.variant === "error" ? "alert" : "summary"}
              accessibilityLiveRegion="polite"
              style={[{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10, paddingLeft: 14, paddingRight: 6, backgroundColor: colors.ink, borderWidth: BORDER, borderColor: tone }, hardShadow(colors.ink)]}
            >
              <PixelIcon
                name={t.icon ?? (t.variant === "success" ? "check" : t.variant === "error" ? "warning-diamond" : "info-box")}
                size={20}
                color={t.variant ? tone : colors.paper}
              />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={headingText(TYPE.small, colors.paper)}>{t.title}</Text>
                {t.description ? <Text style={{ fontSize: TYPE.body, color: colors.muted }}>{t.description}</Text> : null}
              </View>
              {t.action ? (
                <Button label={t.action.label} size="sm" onPress={() => { dismiss(t.id); t.action?.onPress(); }} />
              ) : (
                <Button icon="close" size="icon" variant="ghost" accessibilityLabel="Dismiss" onPress={() => dismiss(t.id)} />
              )}
            </View>
          );
        })}
      </View>
    </ToastContext.Provider>
  );
}

/** `const toast = useToast(); toast({ title: "Logged!" })` */
export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside <ToastProvider>");
  return ctx;
}
