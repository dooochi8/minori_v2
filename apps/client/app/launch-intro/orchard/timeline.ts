import type { Circle, Fruit } from "./fruits";
import { easeInOutCubic, easeInOutSine, progressBetween } from "./math";
import type { Viewport } from "./scenery";
import type { OrchardDot } from "./trees";

export const ORCHARD_DURATION_MS = 4400;
export const MARK_FADE_START = 0.88;

const NIGHT_IN_END = 0.1;
const DOTS_LIT = { start: 0.08, end: 0.3 } as const;
const NIGHT_CLEARING = { start: 0.58, end: 0.86 } as const;
const HALO_START = 0.74;
const CAMERA_ZOOM_END = 1.14;
const CAMERA_FOCUS_Y = 0.55;
const GLOW_LEAD = 0.14;
const GLOW_RISE = 0.12;
const SETTLE_START = 0.85;
const SETTLE_SWELL = 0.05;
const STEADY_SHARE = 0.4;

export type Point = { readonly x: number; readonly y: number };

export type SceneMoment = {
  readonly zoom: number;
  readonly nightAlpha: number;
  readonly clearing: number;
  readonly dotsLit: number;
  readonly halo: number;
  readonly markAlpha: number;
};

export function cameraZoomAt(time: number): number {
  return 1 + (CAMERA_ZOOM_END - 1) * easeInOutSine(progressBetween(time, 0, NIGHT_CLEARING.end));
}

export function sceneAt(time: number): SceneMoment {
  return {
    zoom: cameraZoomAt(time),
    nightAlpha: easeInOutSine(progressBetween(time, 0, NIGHT_IN_END)),
    clearing: easeInOutSine(progressBetween(time, NIGHT_CLEARING.start, NIGHT_CLEARING.end)),
    dotsLit: progressBetween(time, DOTS_LIT.start, DOTS_LIT.end),
    halo: Math.sin(Math.PI * progressBetween(time, HALO_START, 1)),
    markAlpha: easeInOutSine(progressBetween(time, MARK_FADE_START, 1)),
  };
}

export function throughCamera({ x, y }: Point, zoom: number, { width, height }: Viewport): Point {
  const focusX = width / 2;
  const focusY = height * CAMERA_FOCUS_Y;
  return { x: focusX + (x - focusX) * zoom, y: focusY + (y - focusY) * zoom };
}

export function dotTwinkleAt(dot: OrchardDot, time: number): number {
  return 0.6 + 0.4 * Math.sin(dot.twinkle + time * 14);
}

export type Flight = {
  readonly fruit: Fruit;
  readonly home: OrchardDot;
  readonly target: Point;
  readonly targetWidth: number;
};

export type FlightMoment = {
  readonly position: Point;
  readonly scale: number;
  readonly glowRadius: number;
  readonly glow: number;
};

export function flightAt(flight: Flight, time: number, viewport: Viewport): FlightMoment {
  const { fruit: { launch }, home, target, targetWidth } = flight;
  const launchAt = launch.arriveAt - launch.travel;
  const travelled = progressBetween(time, launchAt, launch.arriveAt);
  const eased = easeInOutCubic(travelled);
  const zoomAtLaunch = cameraZoomAt(Math.min(time, launchAt));
  const from = throughCamera(home, zoomAtLaunch, viewport);
  const startScale = (home.radius * 2 * zoomAtLaunch) / targetWidth;
  const perspective = (startScale / (1 - eased * (1 - startScale)) - startScale) / (1 - startScale);
  const approach = perspective * (1 - STEADY_SHARE) + eased * STEADY_SHARE;
  const arc = Math.sin(Math.PI * approach);
  const bend = (home.x < viewport.width / 2 ? -1 : 1) * viewport.width * 0.06;
  const swell = 1 + SETTLE_SWELL * Math.sin(Math.PI * progressBetween(travelled, SETTLE_START, 1));
  const scale = (startScale + (1 - startScale) * approach) * swell;
  const glowAt = Math.max(DOTS_LIT.start, launchAt - GLOW_LEAD);
  const flicker = 0.8 + 0.2 * Math.sin(time * 30 + glowAt * 40);
  return {
    position: {
      x: from.x + (target.x - from.x) * approach + arc * bend,
      y: from.y + (target.y - from.y) * approach - arc * viewport.height * launch.lift,
    },
    scale,
    glowRadius: Math.max(home.radius * cameraZoomAt(time) * 6, scale * targetWidth * 0.75),
    glow: progressBetween(time, glowAt, glowAt + GLOW_RISE) * flicker * (1 - approach),
  };
}

export function fruitCircleAt(flight: Flight, moment: FlightMoment): Circle {
  return { ...moment.position, radius: (flight.targetWidth * moment.scale) / 2 };
}

export function overlapProgress(first: Circle, second: Circle, firstHome: Circle, secondHome: Circle): number {
  const depth = (one: Circle, other: Circle) => one.radius + other.radius - Math.hypot(other.x - one.x, other.y - one.y);
  return progressBetween(depth(first, second), 0, depth(firstHome, secondHome));
}
