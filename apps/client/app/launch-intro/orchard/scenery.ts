import { createSurface, fillCircle } from "./canvas";
import type { SeededRandom } from "./math";
import { leafColor, mixColors, NIGHT, rgba } from "./palette";
import { paintTree, type OrchardDot, type Tree } from "./trees";

export type Viewport = { readonly width: number; readonly height: number };

const HORIZON_Y = 0.58;
const STAR_COUNT = 150;
const GRASS_COUNT = 420;
const GRASS_TOP_Y = 0.8;
const LANE_ALPHA = 0.022;
const MOON_GLOW_ALPHA = 0.3;

function paintSky(context: CanvasRenderingContext2D, { width, height }: Viewport, random: SeededRandom): void {
  const horizon = height * HORIZON_Y;
  const sky = context.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, rgba(NIGHT.skyTop));
  sky.addColorStop(1, rgba(NIGHT.skyBottom));
  context.fillStyle = sky;
  context.fillRect(0, 0, width, horizon + 2);

  const moon = { x: width * 0.24, y: height * 0.16, radius: Math.min(width, height) * 0.034 };
  const stars = STAR_COUNT * Math.max(1, width / height);
  for (let index = 0; index < stars; index += 1) {
    const x = random() * width;
    const y = horizon * 0.9 * random() ** 1.4;
    if (Math.hypot(x - moon.x, y - moon.y) < moon.radius * 4) continue;
    context.fillStyle = rgba(NIGHT.star, 0.25 + 0.65 * random() * (1 - y / horizon));
    fillCircle(context, x, y, 0.3 + 0.8 * random() ** 2);
  }

  const glow = context.createRadialGradient(moon.x, moon.y, moon.radius, moon.x, moon.y, Math.max(moon.radius, width * 0.45));
  glow.addColorStop(0, rgba(NIGHT.moonGlow, MOON_GLOW_ALPHA));
  glow.addColorStop(1, rgba(NIGHT.moonGlow, 0));
  context.fillStyle = glow;
  context.fillRect(0, 0, width, horizon + 2);
  const disc = context.createRadialGradient(moon.x - moon.radius * 0.3, moon.y - moon.radius * 0.3, 0, moon.x, moon.y, moon.radius);
  disc.addColorStop(0, rgba(NIGHT.moon));
  disc.addColorStop(1, rgba(mixColors(NIGHT.moon, NIGHT.moonGlow, 0.25)));
  context.fillStyle = disc;
  fillCircle(context, moon.x, moon.y, moon.radius);
}

function paintHills(context: CanvasRenderingContext2D, { width, height }: Viewport): void {
  const horizon = height * HORIZON_Y;
  context.fillStyle = rgba(mixColors(NIGHT.groundFar, NIGHT.haze, 0.7));
  context.beginPath();
  context.moveTo(0, horizon + 2);
  for (let index = 0; index <= 8; index += 1) {
    context.lineTo((index / 8) * width, horizon - height * (0.012 + 0.018 * Math.abs(Math.sin(index * 1.3 + 0.4))));
  }
  context.lineTo(width, horizon + 2);
  context.closePath();
  context.fill();
}

function paintGround(context: CanvasRenderingContext2D, { width, height }: Viewport): void {
  const horizon = height * HORIZON_Y;
  const ground = context.createLinearGradient(0, horizon, 0, height);
  ground.addColorStop(0, rgba(mixColors(NIGHT.groundFar, NIGHT.haze, 0.5)));
  ground.addColorStop(0.35, rgba(NIGHT.groundFar));
  ground.addColorStop(1, rgba(NIGHT.groundNear));
  context.fillStyle = ground;
  context.fillRect(0, horizon, width, height - horizon);

  const vanishingX = width / 2;
  const laneWidth = Math.min(width, height) * 0.14;
  const lanesPerSide = Math.ceil(vanishingX / laneWidth) + 2;
  const firstLane = lanesPerSide % 2 === 0 ? -lanesPerSide : 1 - lanesPerSide;
  context.fillStyle = rgba(NIGHT.lane, LANE_ALPHA);
  for (let lane = firstLane; lane <= lanesPerSide; lane += 2) {
    const left = lane * laneWidth;
    const right = left + laneWidth;
    context.beginPath();
    context.moveTo(vanishingX + left * 0.02, horizon);
    context.lineTo(vanishingX + right * 0.02, horizon);
    context.lineTo(vanishingX + right, height);
    context.lineTo(vanishingX + left, height);
    context.closePath();
    context.fill();
  }
}

function paintGrass(context: CanvasRenderingContext2D, { width, height }: Viewport, random: SeededRandom): void {
  context.lineCap = "round";
  const blades = GRASS_COUNT * Math.max(1, width / height);
  for (let index = 0; index < blades; index += 1) {
    const nearness = random();
    const y = height * (GRASS_TOP_Y + (1 - GRASS_TOP_Y) * nearness);
    const x = random() * width;
    const length = height * (0.006 + 0.014 * nearness) * (0.6 + 0.6 * random());
    context.strokeStyle = rgba(leafColor(0.15 + 0.6 * random()), 0.25 + 0.3 * nearness);
    context.lineWidth = 0.6 + nearness * 0.8;
    context.beginPath();
    context.moveTo(x, y);
    context.quadraticCurveTo(x + length * 0.1, y - length * 0.6, x + (random() - 0.5) * length * 0.6, y - length);
    context.stroke();
  }
}

export function paintNightOrchard(
  viewport: Viewport,
  pixelRatio: number,
  trees: readonly Tree[],
  pickedDots: ReadonlySet<OrchardDot>,
  random: SeededRandom,
): CanvasImageSource | null {
  const surface = createSurface(Math.round(viewport.width * pixelRatio), Math.round(viewport.height * pixelRatio));
  if (surface === null) return null;
  const { canvas, context } = surface;
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  paintSky(context, viewport, random);
  paintHills(context, viewport);
  paintGround(context, viewport);
  for (const tree of trees) if (tree.row !== "near") paintTree(context, tree, pickedDots);
  paintGrass(context, viewport, random);
  for (const tree of trees) if (tree.row === "near") paintTree(context, tree, pickedDots);
  return canvas;
}
