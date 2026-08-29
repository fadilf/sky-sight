import Svg, { Path } from "react-native-svg";
import type { StyleProp, ViewStyle } from "react-native";

export type RetroSvgIconName =
  | "camera-switch"
  | "compass"
  | "edit"
  | "map"
  | "radar";

const PATHS: Record<RetroSvgIconName, string> = {
  map: "M2 5h2v15H2zM4 3h6v2H4zM8 5h2v16H8zM10 19h6v2h-6zM14 3h2v16h-2zM16 3h6v2h-6zM20 5h2v16h-2zM5 8h2v2H5zm6 3h2v2h-2zm6-3h2v2h-2zm0 6h2v2h-2z",
  edit: "M4 3h10v2H4zM2 5h2v16H2zm2 14h16v2H4zm14-6h2v6h-2zM16 3h4v2h-4zm4 2h2v4h-2zm-2 4h2v2h-2zm-2 2h2v2h-2zm-2 2h2v2h-2zm-2 2h2v2h-2zm-4 0h4v4H8z",
  compass: "M8 2h8v2H8zM4 4h4v2H4zm12 0h4v2h-4zM2 8h2v8H2zm18 0h2v8h-2zM4 16h4v2H4zm12 0h4v2h-4zM8 18h8v2H8zm3-12h2v4h-2zm-2 4h2v4H9zm4 0h2v4h-2zm-2 4h2v4h-2z",
  radar: "M4 2h16v2H4zM2 4h2v16H2zm18 0h2v16h-2zM4 20h16v2H4zM6 6h8v2H6zM6 8h2v8H6zm2 8h8v2H8zm8-6h2v6h-2zM10 10h4v2h-4zm0 2h2v2h-2zm2 2h2v2h-2zm2 2h2v2h-2z",
  "camera-switch": "M7 6h3l2-2h4l2 2h2v10h-2V8H6v8H4V6h3zm4 4h4v4h-4zM2 18h6v2H2zm0-2h2v2H2zm6 2h2v2H8zm8 0h6v2h-6zm-2 0h2v2h-2zm6-2h2v2h-2z",
};

export function RetroSvgIcon({
  name,
  size = 24,
  color,
  style,
}: {
  name: RetroSvgIconName;
  size?: number;
  color: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" style={style}>
      <Path d={PATHS[name]} fill={color} />
    </Svg>
  );
}
