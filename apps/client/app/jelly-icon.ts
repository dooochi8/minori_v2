import "./jelly-icon.css";

export type JellySize = `${number}${"rem" | "em"}`;

const DRAWN_PX = 24;

export function jellyIconProps(size: JellySize, paint: "ink" | "own" = "ink") {
  return { className: `jelly-icon jelly-icon--${paint}`, size: DRAWN_PX, cutout: true, style: { width: size, height: size } } as const;
}

export const JELLY_ICON_PROPS = jellyIconProps("1.125rem");
