import { useEffect, useRef, useState, type ReactNode } from "react";
import { Dimensions, Modal, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAppTheme } from "../../theme/ThemeProvider";
import { mix, withAlpha } from "../../theme/retro";
import { useReduceMotion } from "../capture/shared";
import { PixelIcon, type PixelIconName } from "../PixelIcon";
import { Text } from "../RetroText";
import { Button } from "./Button";
import { BORDER, hardShadow, headingText, MIN_TOUCH, TYPE } from "./tokens";

function Scrim({ onPress, label = "Close" }: { onPress?: () => void; label?: string }) {
  const { colors } = useAppTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={onPress ? label : undefined}
      style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: withAlpha(colors.ink, 0.7) }}
    />
  );
}

function CloseButton({ onPress }: { onPress: () => void }) {
  const { colors } = useAppTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel="Close" hitSlop={4}
      style={{ width: MIN_TOUCH, height: MIN_TOUCH, alignItems: "center", justifyContent: "center" }}>
      <PixelIcon name="close" size={20} color={colors.paper} />
    </Pressable>
  );
}

/**
 * Centered modal panel with a title bar. Tapping outside closes it unless
 * `dismissible` is false.
 */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  dismissible = true,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children?: ReactNode;
  footer?: ReactNode;
  dismissible?: boolean;
}) {
  const { colors } = useAppTheme();
  const reduceMotion = useReduceMotion();
  const close = () => onOpenChange(false);
  return (
    <Modal transparent visible={open} animationType={reduceMotion ? "none" : "fade"} onRequestClose={dismissible ? close : undefined} statusBarTranslucent>
      <View style={{ flex: 1, justifyContent: "center", padding: 24 }}>
        <Scrim onPress={dismissible ? close : undefined} />
        <View accessibilityViewIsModal style={[{ backgroundColor: colors.panel, borderWidth: BORDER, borderColor: colors.ink }, hardShadow(colors.ink)]}>
          <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: 16, paddingRight: 4, minHeight: 52, backgroundColor: colors.background, borderBottomWidth: BORDER, borderColor: colors.ink }}>
            <Text accessibilityRole="header" style={[headingText(TYPE.heading, colors.paper), { flex: 1 }]}>{title}</Text>
            {dismissible ? <CloseButton onPress={close} /> : null}
          </View>
          <View style={{ padding: 16, gap: 16 }}>
            {description ? <Text style={{ fontSize: TYPE.body, color: colors.muted }}>{description}</Text> : null}
            {children}
            {footer ? <View style={{ flexDirection: "row", gap: 12 }}>{footer}</View> : null}
          </View>
        </View>
      </View>
    </Modal>
  );
}

/** Confirmation for an action that can't be undone. Only the two buttons close it. */
export function AlertDialog({
  open,
  onOpenChange,
  title,
  description,
  actionLabel,
  onAction,
  cancelLabel = "Cancel",
  destructive = true,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  actionLabel: string;
  onAction: () => void;
  cancelLabel?: string;
  destructive?: boolean;
}) {
  const { colors } = useAppTheme();
  const reduceMotion = useReduceMotion();
  return (
    <Modal transparent visible={open} animationType={reduceMotion ? "none" : "fade"} onRequestClose={() => onOpenChange(false)} statusBarTranslucent>
      <View style={{ flex: 1, justifyContent: "center", padding: 24 }}>
        <Scrim />
        <View accessibilityViewIsModal accessibilityRole="alert" style={[{ padding: 20, gap: 16, backgroundColor: colors.panel, borderWidth: BORDER, borderColor: destructive ? colors.red : colors.ink }, hardShadow(colors.ink)]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
            {destructive ? (
              <View style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center", backgroundColor: colors.red, borderWidth: BORDER, borderColor: colors.ink }}>
                <PixelIcon name="warning-diamond" size={24} color={colors.ink} />
              </View>
            ) : null}
            <Text accessibilityRole="header" style={[headingText(TYPE.heading, colors.paper), { flex: 1 }]}>{title}</Text>
          </View>
          <Text style={{ fontSize: TYPE.body, lineHeight: 22, color: colors.white }}>{description}</Text>
          <View style={{ flexDirection: "row", gap: 12 }}>
            <Button label={cancelLabel} variant="outline" onPress={() => onOpenChange(false)} style={{ flex: 1 }} />
            <Button label={actionLabel} variant={destructive ? "destructive" : "default"} style={{ flex: 1 }}
              onPress={() => { onAction(); onOpenChange(false); }} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

/** Panel that slides up from the bottom of the screen. */
export function Sheet({
  open,
  onOpenChange,
  title,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children?: ReactNode;
}) {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  const close = () => onOpenChange(false);
  return (
    <Modal transparent visible={open} animationType={reduceMotion ? "none" : "slide"} onRequestClose={close} statusBarTranslucent>
      <View style={{ flex: 1, justifyContent: "flex-end" }}>
        <Scrim onPress={close} />
        <View accessibilityViewIsModal style={{ maxHeight: "85%", backgroundColor: colors.background, borderTopWidth: BORDER, borderColor: colors.ink, paddingBottom: insets.bottom + 16 }}>
          <View style={{ alignSelf: "center", width: 40, height: 4, marginTop: 10, backgroundColor: colors.panelLight }} />
          <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: 24, paddingRight: 12 }}>
            <Text accessibilityRole="header" style={[headingText(TYPE.heading, colors.paper), { flex: 1 }]}>{title}</Text>
            <CloseButton onPress={close} />
          </View>
          <ScrollView contentContainerStyle={{ paddingHorizontal: 24, gap: 16 }}>{children}</ScrollView>
        </View>
      </View>
    </Modal>
  );
}

type Rect = { x: number; y: number; width: number; height: number };

/** Measures the anchor each time `open` turns true, so floating content can sit beside it. */
function useAnchor(open: boolean) {
  const ref = useRef<View>(null);
  const [rect, setRect] = useState<Rect | null>(null);
  useEffect(() => {
    if (!open) return;
    ref.current?.measureInWindow((x, y, width, height) => setRect({ x, y, width, height }));
  }, [open]);
  return { ref, rect };
}

/** Floating panel placed under (or above) its anchor, clamped to the screen edges. */
function Floating({
  open,
  onClose,
  rect,
  width,
  align = "start",
  children,
}: {
  open: boolean;
  onClose: () => void;
  rect: Rect | null;
  width: number;
  align?: "start" | "end";
  children: ReactNode;
}) {
  const { colors } = useAppTheme();
  const win = Dimensions.get("window");
  if (!rect) return null;
  const left = Math.max(8, Math.min(win.width - width - 8, align === "end" ? rect.x + rect.width - width : rect.x));
  const below = rect.y + rect.height + 6;
  const showAbove = below > win.height * 0.6;
  const vertical = showAbove ? { bottom: win.height - rect.y + 6 } : { top: below };
  return (
    <Modal transparent visible={open} animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" style={{ flex: 1 }} />
      <View
        accessibilityViewIsModal
        style={[{ position: "absolute", left, width, maxHeight: win.height * 0.5, backgroundColor: colors.panel, borderWidth: BORDER, borderColor: colors.ink }, vertical, hardShadow(colors.ink)]}
      >
        {children}
      </View>
    </Modal>
  );
}

/** Floating panel for arbitrary content, anchored to `anchor`. */
export function Popover({
  open,
  onOpenChange,
  anchor,
  width = 280,
  align,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchor: ReactNode;
  width?: number;
  align?: "start" | "end";
  children: ReactNode;
}) {
  const { ref, rect } = useAnchor(open);
  return (
    <>
      <View ref={ref} collapsable={false} style={{ alignSelf: "flex-start" }}>{anchor}</View>
      <Floating open={open} onClose={() => onOpenChange(false)} rect={rect} width={width} align={align}>
        <View style={{ padding: 16, gap: 12 }}>{children}</View>
      </Floating>
    </>
  );
}

export type MenuEntry =
  | { type: "item"; label: string; onSelect: () => void; icon?: PixelIconName; disabled?: boolean; destructive?: boolean; checked?: boolean }
  | { type: "label"; label: string }
  | { type: "separator" };

/** Action menu anchored to `anchor`. Items with `checked` act as toggles. */
export function DropdownMenu({
  open,
  onOpenChange,
  anchor,
  items,
  width = 260,
  align = "end",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchor: ReactNode;
  items: MenuEntry[];
  width?: number;
  align?: "start" | "end";
}) {
  const { colors } = useAppTheme();
  const { ref, rect } = useAnchor(open);
  const close = () => onOpenChange(false);
  return (
    <>
      <View ref={ref} collapsable={false} style={{ alignSelf: "flex-start" }}>{anchor}</View>
      <Floating open={open} onClose={close} rect={rect} width={width} align={align}>
        <ScrollView accessibilityRole="menu" contentContainerStyle={{ paddingVertical: 8 }}>
          {items.map((it, i) => {
            if (it.type === "separator") return <View key={i} style={{ height: BORDER, marginVertical: 8, backgroundColor: colors.ink }} />;
            if (it.type === "label") {
              return <Text key={i} style={[headingText(TYPE.small, colors.muted), { paddingHorizontal: 14, paddingVertical: 6 }]}>{it.label}</Text>;
            }
            const fg = it.destructive ? mix(colors.red, colors.white, 0.3) : colors.paper;
            return (
              <Pressable
                key={i}
                disabled={it.disabled}
                onPress={() => { close(); it.onSelect(); }}
                accessibilityRole={it.checked === undefined ? "menuitem" : "checkbox"}
                accessibilityLabel={it.label}
                accessibilityState={{ disabled: !!it.disabled, checked: it.checked }}
                style={({ pressed }) => ({
                  minHeight: MIN_TOUCH, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 10,
                  backgroundColor: pressed ? colors.yellow : "transparent", opacity: it.disabled ? 0.5 : 1,
                })}
              >
                {({ pressed }) => (
                  <>
                    {it.icon ? <PixelIcon name={it.icon} size={18} color={pressed ? colors.ink : fg} /> : null}
                    <Text style={[headingText(TYPE.small, pressed ? colors.ink : fg), { flex: 1 }]}>{it.label}</Text>
                    {it.checked ? <PixelIcon name="check" size={18} color={pressed ? colors.ink : colors.paper} /> : null}
                  </>
                )}
              </Pressable>
            );
          })}
        </ScrollView>
      </Floating>
    </>
  );
}

export type SelectOption<T extends string> = { value: T; label: string; detail?: string; disabled?: boolean };
export type SelectGroup<T extends string> = { label?: string; options: SelectOption<T>[] };

/** Field that opens a list of options anchored below it. */
export function Select<T extends string>({
  value,
  onValueChange,
  groups,
  placeholder = "Choose…",
  accessibilityLabel,
}: {
  value: T | null;
  onValueChange: (value: T) => void;
  groups: SelectGroup<T>[];
  placeholder?: string;
  accessibilityLabel: string;
}) {
  const { colors } = useAppTheme();
  const [open, setOpen] = useState(false);
  const { ref, rect } = useAnchor(open);
  const selected = groups.flatMap((g) => g.options).find((o) => o.value === value);
  return (
    <>
      <Pressable
        ref={ref}
        onPress={() => setOpen(true)}
        accessibilityRole="combobox"
        accessibilityLabel={accessibilityLabel}
        accessibilityValue={{ text: selected?.label ?? placeholder }}
        accessibilityState={{ expanded: open }}
        style={{ minHeight: 48, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: colors.panel, borderWidth: BORDER, borderColor: open ? colors.sky : colors.ink }}
      >
        <Text style={{ flex: 1, fontSize: TYPE.body, color: selected ? colors.white : colors.muted }}>{selected?.label ?? placeholder}</Text>
        <PixelIcon name={open ? "chevron-up" : "chevron-down"} size={18} color={colors.paper} />
      </Pressable>
      <Floating open={open} onClose={() => setOpen(false)} rect={rect} width={rect?.width ?? 280}>
        <ScrollView contentContainerStyle={{ paddingVertical: 8 }}>
          {groups.map((g, gi) => (
            <View key={gi}>
              {gi ? <View style={{ height: BORDER, marginVertical: 8, backgroundColor: colors.ink }} /> : null}
              {g.label ? <Text style={[headingText(TYPE.small, colors.muted), { paddingHorizontal: 14, paddingVertical: 6 }]}>{g.label}</Text> : null}
              {g.options.map((o) => {
                const on = o.value === value;
                return (
                  <Pressable
                    key={o.value}
                    disabled={o.disabled}
                    onPress={() => { setOpen(false); onValueChange(o.value); }}
                    accessibilityRole="menuitem"
                    accessibilityLabel={o.label}
                    accessibilityState={{ selected: on, disabled: !!o.disabled }}
                    style={{ minHeight: MIN_TOUCH, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: on ? colors.yellow : "transparent", opacity: o.disabled ? 0.5 : 1 }}
                  >
                    <Text style={[headingText(TYPE.small, on ? colors.ink : colors.paper), { flex: 1 }]}>{o.label}</Text>
                    {on ? <PixelIcon name="check" size={18} color={colors.ink} /> : o.detail ? <Text style={headingText(TYPE.small, colors.muted)}>{o.detail}</Text> : null}
                  </Pressable>
                );
              })}
            </View>
          ))}
        </ScrollView>
      </Floating>
    </>
  );
}

/**
 * Short label shown on long press, for icon-only controls. The label is also
 * exposed to screen readers as the hint, since they can't see the bubble.
 */
export function Tooltip({ label, children }: { label: string; children: ReactNode }) {
  const { colors } = useAppTheme();
  const [open, setOpen] = useState(false);
  const { ref, rect } = useAnchor(open);
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => setOpen(false), 1800);
    return () => clearTimeout(t);
  }, [open]);
  const win = Dimensions.get("window");
  return (
    <>
      <Pressable ref={ref} onLongPress={() => setOpen(true)} accessibilityHint={label} style={{ alignSelf: "flex-start" }}>
        {children}
      </Pressable>
      {open && rect ? (
        <Modal transparent visible animationType="none" onRequestClose={() => setOpen(false)}>
          <Pressable style={{ flex: 1 }} onPress={() => setOpen(false)} accessibilityLabel="Close" accessibilityRole="button" />
          <View
            accessibilityRole="text"
            style={{ position: "absolute", bottom: win.height - rect.y + 8, left: Math.max(8, rect.x + rect.width / 2 - 120), width: 240, alignItems: "center" }}
          >
            <View style={{ paddingHorizontal: 12, paddingVertical: 8, backgroundColor: colors.ink }}>
              <Text style={{ fontSize: TYPE.body, color: colors.paper }}>{label}</Text>
            </View>
          </View>
        </Modal>
      ) : null}
    </>
  );
}
