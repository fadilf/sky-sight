import type { ReactNode } from "react";
import { Image, View, type ImageSourcePropType, type StyleProp, type ViewStyle } from "react-native";
import { useAppTheme } from "../../theme/ThemeProvider";
import { PixelIcon, type PixelIconName } from "../PixelIcon";
import { Text } from "../RetroText";
import { BORDER, hardShadow, headingText, TYPE } from "./tokens";

/** Panel with the 3px ink border and hard shadow. */
export function Card({ children, style }: { children?: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { colors } = useAppTheme();
  return (
    <View style={[{ backgroundColor: colors.panel, borderWidth: BORDER, borderColor: colors.ink }, hardShadow(colors.ink), style]}>
      {children}
    </View>
  );
}

export function CardContent({ children, style }: { children?: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ padding: 16, gap: 12 }, style]}>{children}</View>;
}

export function CardTitle({ children }: { children: string }) {
  const { colors } = useAppTheme();
  return <Text accessibilityRole="header" style={headingText(TYPE.heading, colors.paper)}>{children}</Text>;
}

export function CardDescription({ children }: { children: ReactNode }) {
  const { colors } = useAppTheme();
  return <Text style={{ fontSize: TYPE.body, color: colors.muted }}>{children}</Text>;
}

export function CardFooter({ children }: { children?: ReactNode }) {
  return <View style={{ flexDirection: "row", gap: 12, paddingTop: 4 }}>{children}</View>;
}

export type BadgeVariant = "default" | "secondary" | "outline" | "success" | "destructive";

/** Small status chip. */
export function Badge({ label, variant = "outline" }: { label: string; variant?: BadgeVariant }) {
  const { colors } = useAppTheme();
  const fill = variant === "default" ? colors.yellow : variant === "secondary" ? colors.sky : variant === "destructive" ? colors.red : undefined;
  const line = fill ?? (variant === "success" ? colors.green : colors.panelLight);
  const fg = fill ? colors.ink : variant === "success" ? colors.green : colors.paper;
  return (
    <View style={{ alignSelf: "flex-start", paddingHorizontal: 8, paddingVertical: 1, borderWidth: 2, borderColor: line, backgroundColor: fill ?? "transparent" }}>
      <Text style={{ fontSize: TYPE.body, color: fg }}>{label}</Text>
    </View>
  );
}

/** Genus code chip, e.g. "Cu". */
export function CodeBadge({ code, color }: { code: string; color?: string }) {
  const { colors } = useAppTheme();
  return (
    <View style={{ alignSelf: "flex-start", paddingHorizontal: 5, paddingVertical: 3, backgroundColor: colors.ink }}>
      <Text style={headingText(TYPE.small, color ?? colors.paper)}>{code}</Text>
    </View>
  );
}

/** Square avatar: a photo, initials, or an icon. */
export function Avatar({
  source,
  initials,
  icon,
  size = 52,
  accessibilityLabel,
}: {
  source?: ImageSourcePropType;
  initials?: string;
  icon?: PixelIconName;
  size?: number;
  accessibilityLabel?: string;
}) {
  const { colors } = useAppTheme();
  return (
    <View
      accessible={!!accessibilityLabel}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole={accessibilityLabel ? "image" : undefined}
      style={[
        { width: size, height: size, alignItems: "center", justifyContent: "center", overflow: "hidden", backgroundColor: colors.panel, borderWidth: BORDER, borderColor: colors.ink },
        hardShadow(colors.ink, 3),
      ]}
    >
      {source ? (
        <Image source={source} style={{ width: "100%", height: "100%" }} resizeMode="cover" />
      ) : icon ? (
        <PixelIcon name={icon} size={size / 2} color={colors.muted} />
      ) : (
        <Text style={headingText(TYPE.heading, colors.yellow)}>{initials ?? ""}</Text>
      )}
    </View>
  );
}

/** Divider. Dashed inside a page, solid ink inside a panel. */
export function Separator({
  orientation = "horizontal",
  variant = "dashed",
  style,
}: {
  orientation?: "horizontal" | "vertical";
  variant?: "dashed" | "solid";
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useAppTheme();
  const solid = variant === "solid";
  const side = orientation === "horizontal"
    ? { height: 0, alignSelf: "stretch" as const, borderTopWidth: solid ? BORDER : 2 }
    : { width: 0, alignSelf: "stretch" as const, borderLeftWidth: solid ? BORDER : 2 };
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no"
      style={[side, { borderStyle: solid ? "solid" : "dashed", borderColor: solid ? colors.ink : colors.panelLight }, style]}
    />
  );
}

export type TableColumn<K extends string> = { key: K; title: string; flex?: number; align?: "left" | "right" };

/** Simple data table: an ink header row and bordered rows. Cells can be text or any node. */
export function Table<K extends string>({
  columns,
  rows,
  rowKey,
}: {
  columns: TableColumn<K>[];
  rows: Record<K, ReactNode>[];
  rowKey?: (row: Record<K, ReactNode>, index: number) => string;
}) {
  const { colors } = useAppTheme();
  const cell = (c: TableColumn<K>): ViewStyle => ({ flex: c.flex ?? 1, alignItems: c.align === "right" ? "flex-end" : "flex-start" });
  return (
    <View style={[{ borderWidth: BORDER, borderColor: colors.ink, backgroundColor: colors.panel }, hardShadow(colors.ink)]}>
      <View accessibilityRole="header" style={{ flexDirection: "row", gap: 10, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: colors.ink }}>
        {columns.map((c) => (
          <View key={c.key} style={cell(c)}>
            <Text style={headingText(TYPE.small, colors.muted)}>{c.title}</Text>
          </View>
        ))}
      </View>
      {rows.map((row, i) => (
        <View
          key={rowKey ? rowKey(row, i) : String(i)}
          style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: i ? 2 : 0, borderColor: colors.background }}
        >
          {columns.map((c) => (
            <View key={c.key} style={cell(c)}>
              {typeof row[c.key] === "string" || typeof row[c.key] === "number" ? (
                <Text style={{ fontSize: TYPE.body, color: colors.white }}>{row[c.key]}</Text>
              ) : (
                row[c.key]
              )}
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}
