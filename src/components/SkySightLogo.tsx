import Svg, { Rect } from "react-native-svg";

/**
 * The simplified Sky Sight mark: viewfinder corners around a pixel cloud, on a
 * 24-cell grid. Same cells as assets/sky-sight-mark.svg (the app icon), which
 * is generated from this list.
 */
const MARK_RECTS: readonly [number, number, number, number][] = [
  [2, 2, 7, 2], [2, 4, 2, 5],
  [15, 2, 7, 2], [20, 4, 2, 5],
  [2, 20, 7, 2], [2, 15, 2, 5],
  [15, 20, 7, 2], [20, 15, 2, 5],
  [10, 9, 3, 2], [8, 11, 8, 2], [7, 13, 10, 2],
];

type Props = {
  size: number;
  /** Mark colour; defaults to the icon's cream. Pass the tab tint to match other icons. */
  color?: string;
  /** Fill the square behind the mark (the app-icon look). */
  showBackground?: boolean;
  backgroundColor?: string;
};

export function SkySightLogo({
  size,
  color = "#fbfff7",
  showBackground = false,
  backgroundColor = "#17475b",
}: Props) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      accessibilityLabel="Sky Sight"
      role="img"
    >
      {showBackground ? <Rect width={24} height={24} fill={backgroundColor} /> : null}
      {MARK_RECTS.map(([x, y, w, h], i) => (
        <Rect key={i} x={x} y={y} width={w} height={h} fill={color} />
      ))}
    </Svg>
  );
}
