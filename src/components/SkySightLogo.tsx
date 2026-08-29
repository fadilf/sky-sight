import Svg, { Path, Rect } from "react-native-svg";

type Props = {
  size: number;
  showBackground?: boolean;
};

/** The Sky Sight app mark, drawn on the same 8 px grid as its source SVG. */
export function SkySightLogo({ size, showBackground = true }: Props) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 256 256"
      accessibilityLabel="Sky Sight"
      role="img"
    >
      {showBackground ? <Rect width="256" height="256" fill="#17475b" /> : null}
      <Path fill="#fbfff7" d="M32 96V32h64v16H48v48zM160 32h64v64h-16V48h-48zM32 160h16v48h48v16H32zM208 160h16v64h-64v-16h48z" />
      <Path fill="#10283b" d="M72 176v-16h16v-24h16v-16h16V96h40v16h24v16h16v24h16v24h-16v16H72z" />
      <Path fill="#efffe9" d="M56 160v-16h16v-24h16v-16h16V80h40v16h24v16h16v24h16v24h-16v16H56z" />
      <Path fill="#fbfff7" d="M104 104h16V88h32v16h24v16h16v24h-16v-16h-24v-16h-32v16h-16z" />
      <Path fill="#f5cf5c" d="M72 144h16v16H72zm16 16h16v16H88z" />
      <Rect x="120" y="136" width="16" height="16" fill="#28677a" />
    </Svg>
  );
}
