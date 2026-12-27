import { clamp01 } from "./math";

export type Rgb = readonly [red: number, green: number, blue: number];
export type OrchardTone = "light" | "dark";

export const NIGHT = {
  skyTop: [6, 9, 24],
  skyBottom: [27, 34, 69],
  haze: [31, 39, 73],
  groundFar: [18, 23, 49],
  groundNear: [7, 9, 20],
  leaves: [[4, 6, 12], [12, 17, 31], [25, 34, 52], [58, 74, 104]],
  barkShade: [4, 5, 10],
  barkLit: [27, 33, 49],
  fruit: [207, 118, 58],
  fruitShine: [255, 207, 148],
  fruitShade: [40, 20, 10],
  moon: [244, 236, 216],
  moonGlow: [108, 121, 170],
  star: [255, 244, 226],
  lane: [255, 255, 255],
  shadow: [0, 0, 0],
} as const satisfies Readonly<Record<string, Rgb | readonly [Rgb, Rgb, Rgb, Rgb]>>;

export const GLOW_CORE: Rgb = [255, 246, 226];
export const GLOW_ON_NIGHT: Rgb = [255, 176, 104];
export const GLOW_ON_PAPER: Rgb = [255, 150, 70];

export function mixColors(from: Rgb, to: Rgb, ratio: number): Rgb {
  return [
    from[0] + (to[0] - from[0]) * ratio,
    from[1] + (to[1] - from[1]) * ratio,
    from[2] + (to[2] - from[2]) * ratio,
  ];
}

export function rgba(color: Rgb, alpha = 1): string {
  return `rgba(${Math.round(color[0])},${Math.round(color[1])},${Math.round(color[2])},${alpha})`;
}

export function leafColor(brightness: number): Rgb {
  const [darkest, dark, bright, brightest] = NIGHT.leaves;
  const position = clamp01(brightness) * 3;
  if (position < 1) return mixColors(darkest, dark, position);
  if (position < 2) return mixColors(dark, bright, position - 1);
  return mixColors(bright, brightest, position - 2);
}
