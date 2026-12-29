import "./jelly-icon.css";

export type JellySize = `${number}${"rem" | "em"}`;

export function jellyIconProps(size: JellySize, paint: "ink" | "own" = "ink") {
  return { className: paint === "ink" ? "jelly-icon jelly-icon--ink" : "jelly-icon", cutout: true, style: { width: size, height: size } } as const;
}

export const BUTTON_ICON_PROPS = jellyIconProps("1.125rem");
