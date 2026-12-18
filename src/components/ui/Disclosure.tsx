import { createContext, useContext, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useAppTheme } from "../../theme/ThemeProvider";
import { PixelIcon } from "../PixelIcon";
import { Text } from "../RetroText";
import { BORDER, hardShadow, headingText, MIN_TOUCH, TYPE } from "./tokens";

const TabsContext = createContext<{ value: string; setValue: (v: string) => void } | null>(null);

function useTabs() {
  const ctx = useContext(TabsContext);
  if (!ctx) throw new Error("Tabs parts must be used inside <Tabs>");
  return ctx;
}

/** Tabs: controlled with value/onValueChange, or uncontrolled from defaultValue. */
export function Tabs({
  value,
  defaultValue,
  onValueChange,
  children,
}: {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  children: ReactNode;
}) {
  const [own, setOwn] = useState(defaultValue ?? "");
  const current = value ?? own;
  const setValue = (v: string) => {
    if (value === undefined) setOwn(v);
    onValueChange?.(v);
  };
  return (
    <TabsContext.Provider value={{ value: current, setValue }}>
      <View style={{ gap: 16 }}>{children}</View>
    </TabsContext.Provider>
  );
}

export function TabsList({ children }: { children: ReactNode }) {
  const { colors } = useAppTheme();
  return (
    <View
      accessibilityRole="tablist"
      style={[{ flexDirection: "row", gap: 3, backgroundColor: colors.ink, borderWidth: BORDER, borderColor: colors.ink }, hardShadow(colors.ink, 3)]}
    >
      {children}
    </View>
  );
}

export function TabsTrigger({ value, label }: { value: string; label: string }) {
  const { colors } = useAppTheme();
  const tabs = useTabs();
  const selected = tabs.value === value;
  return (
    <Pressable
      onPress={() => tabs.setValue(value)}
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      style={{ flex: 1, minHeight: MIN_TOUCH, paddingHorizontal: 8, alignItems: "center", justifyContent: "center", backgroundColor: selected ? colors.yellow : colors.panel }}
    >
      <Text style={headingText(TYPE.small, selected ? colors.ink : colors.white)}>{label}</Text>
    </Pressable>
  );
}

export function TabsContent({ value, children }: { value: string; children: ReactNode }) {
  const tabs = useTabs();
  return tabs.value === value ? <View>{children}</View> : null;
}

const AccordionContext = createContext<{ open: string[]; toggle: (v: string) => void } | null>(null);

/** Stack of collapsible sections. `type="single"` keeps at most one open. */
export function Accordion({
  type = "multiple",
  defaultOpen = [],
  children,
}: {
  type?: "single" | "multiple";
  defaultOpen?: string[];
  children: ReactNode;
}) {
  const { colors } = useAppTheme();
  const [open, setOpen] = useState(defaultOpen);
  const toggle = (v: string) =>
    setOpen((o) => (o.includes(v) ? o.filter((x) => x !== v) : type === "single" ? [v] : [...o, v]));
  return (
    <AccordionContext.Provider value={{ open, toggle }}>
      <View style={[{ backgroundColor: colors.panel, borderWidth: BORDER, borderColor: colors.ink }, hardShadow(colors.ink)]}>
        {children}
      </View>
    </AccordionContext.Provider>
  );
}

export function AccordionItem({
  value,
  title,
  children,
  first,
}: {
  value: string;
  title: string;
  children: ReactNode;
  /** Set on the first item so it has no divider above it. */
  first?: boolean;
}) {
  const { colors } = useAppTheme();
  const ctx = useContext(AccordionContext);
  if (!ctx) throw new Error("AccordionItem must be used inside <Accordion>");
  const expanded = ctx.open.includes(value);
  return (
    <View style={{ borderTopWidth: first ? 0 : BORDER, borderColor: colors.ink }}>
      <Pressable
        onPress={() => ctx.toggle(value)}
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ expanded }}
        style={{ minHeight: 52, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 12 }}
      >
        <Text style={[headingText(TYPE.small, colors.paper), { flex: 1 }]}>{title}</Text>
        <PixelIcon name={expanded ? "chevron-up" : "chevron-down"} size={18} color={colors.paper} />
      </Pressable>
      {expanded ? <View style={{ paddingHorizontal: 14, paddingBottom: 16, paddingTop: 2 }}>{children}</View> : null}
    </View>
  );
}

/** Body copy for accordion panels and tab content. */
export function Prose({ children }: { children: ReactNode }) {
  const { colors } = useAppTheme();
  return <Text style={{ fontSize: TYPE.body, lineHeight: 22, color: colors.white }}>{children}</Text>;
}
