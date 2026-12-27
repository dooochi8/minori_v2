import { drawLens } from "./fruits";
import { overlapProgress } from "./geometry";
import type { OrchardLayout } from "./layout";
import { GLOW_ON_NIGHT, GLOW_ON_PAPER, rgba, type OrchardTone } from "./palette";
import { dotTwinkleAt, flightAt, fruitCircleAt, homeCircle, sceneAt, throughCamera, type SceneMoment } from "./timeline";

const FAINTEST_GLOW = 0.002;

const HALO = {
  light: { color: GLOW_ON_PAPER, alpha: 0.26, blend: "source-over" },
  dark: { color: GLOW_ON_NIGHT, alpha: 0.4, blend: "lighter" },
} as const;

type GlowBrush = { readonly image: CanvasImageSource; readonly blend: GlobalCompositeOperation; readonly flight: number; readonly bloom: number };

function drawGlow(context: CanvasRenderingContext2D, brush: Pick<GlowBrush, "image" | "blend">, x: number, y: number, radius: number, alpha: number): void {
  if (alpha <= FAINTEST_GLOW) return;
  context.globalCompositeOperation = brush.blend;
  context.globalAlpha = alpha;
  context.drawImage(brush.image, x - radius, y - radius, radius * 2, radius * 2);
  context.globalAlpha = 1;
  context.globalCompositeOperation = "source-over";
}

function drawNight(context: CanvasRenderingContext2D, layout: OrchardLayout, scene: SceneMoment, time: number): void {
  if (scene.clearing >= 1) return;
  const { viewport, restingDots, night, glowOnNight } = layout;
  const corner = throughCamera({ x: 0, y: 0 }, scene.zoom, viewport);
  context.globalAlpha = scene.nightAlpha;
  context.drawImage(night, corner.x, corner.y, viewport.width * scene.zoom, viewport.height * scene.zoom);
  const lit = scene.nightAlpha ** 2 * scene.dotsLit * 0.6;
  for (const dot of restingDots) {
    const { x, y } = throughCamera(dot, scene.zoom, viewport);
    drawGlow(context, { image: glowOnNight, blend: "lighter" }, x, y, dot.radius * scene.zoom * 4, lit * dotTwinkleAt(dot, time));
  }
  context.globalAlpha = 1;
  if (scene.clearing > 0) clearFromCenter(context, layout, scene.clearing);
}

function clearFromCenter(context: CanvasRenderingContext2D, { viewport: { width, height } }: OrchardLayout, clearing: number): void {
  const reach = Math.hypot(width / 2, height / 2);
  const softness = reach * 0.6;
  const edge = clearing * (reach + softness);
  const hole = context.createRadialGradient(width / 2, height / 2, Math.max(0, edge - softness), width / 2, height / 2, Math.max(1, edge));
  hole.addColorStop(0, "rgba(0,0,0,1)");
  hole.addColorStop(1, "rgba(0,0,0,0)");
  context.globalCompositeOperation = "destination-out";
  context.fillStyle = hole;
  context.fillRect(0, 0, width, height);
  context.globalCompositeOperation = "source-over";
}

function drawHalo(context: CanvasRenderingContext2D, { viewport: { width, height }, markBox }: OrchardLayout, strength: number, tone: OrchardTone): void {
  if (strength <= 0) return;
  const radius = Math.max(markBox.width, markBox.height) * 0.85;
  const { color, alpha, blend } = HALO[tone];
  const gradient = context.createRadialGradient(width / 2, height / 2, radius * 0.15, width / 2, height / 2, radius);
  gradient.addColorStop(0, rgba(color, alpha * strength));
  gradient.addColorStop(1, rgba(color, 0));
  context.globalCompositeOperation = blend;
  context.fillStyle = gradient;
  context.fillRect(0, 0, width, height);
  context.globalCompositeOperation = "source-over";
}

function glowBrushFor(layout: OrchardLayout, scene: SceneMoment, tone: OrchardTone): GlowBrush {
  return tone === "dark" || scene.clearing < 0.5
    ? { image: layout.glowOnNight, blend: "lighter", flight: 0.95, bloom: 0.4 }
    : { image: layout.glowOnPaper, blend: "source-over", flight: 0.75, bloom: 0.3 };
}

function drawFruits(context: CanvasRenderingContext2D, layout: OrchardLayout, scene: SceneMoment, time: number, brush: GlowBrush): void {
  for (const { flight, sprite } of layout.fruits) {
    const moment = flightAt(flight, time, layout.viewport);
    const { x, y } = moment.position;
    const width = sprite.width * moment.scale;
    const height = sprite.height * moment.scale;
    drawGlow(context, brush, x, y, moment.glowRadius, scene.nightAlpha * moment.glow * brush.flight);
    context.globalAlpha = scene.nightAlpha;
    context.drawImage(sprite.image, x - width / 2, y - height / 2, width, height);
    context.globalAlpha = 1;
  }
}

function drawMiddleFruit(context: CanvasRenderingContext2D, { lensPair, viewport }: OrchardLayout, scene: SceneMoment, time: number, brush: GlowBrush): void {
  const [lowerLeft, lowerRight] = lensPair;
  const left = fruitCircleAt(lowerLeft, time, viewport);
  const right = fruitCircleAt(lowerRight, time, viewport);
  drawLens(context, left, right, scene.nightAlpha);
  const overlap = overlapProgress(left, right, homeCircle(lowerLeft), homeCircle(lowerRight));
  const bloom = Math.sin(Math.PI * overlap) * (1 - scene.clearing * 0.5);
  const x = (left.x + left.radius + right.x - right.radius) / 2;
  const y = (left.y + right.y) / 2;
  drawGlow(context, brush, x, y, Math.min(left.radius, right.radius) * 0.9, bloom * brush.bloom);
}

export function renderOrchard(context: CanvasRenderingContext2D, layout: OrchardLayout, mark: CanvasImageSource | null, tone: OrchardTone, time: number): void {
  const { viewport, markBox, pixelRatio } = layout;
  const scene = sceneAt(time);
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  context.clearRect(0, 0, viewport.width, viewport.height);
  drawNight(context, layout, scene, time);
  drawHalo(context, layout, scene.halo, tone);
  if (mark === null || scene.markAlpha < 1) {
    const brush = glowBrushFor(layout, scene, tone);
    drawFruits(context, layout, scene, time, brush);
    drawMiddleFruit(context, layout, scene, time, brush);
  }
  if (mark === null || scene.markAlpha <= 0) return;
  context.globalAlpha = scene.markAlpha;
  context.drawImage(mark, markBox.x, markBox.y, markBox.width, markBox.height);
  context.globalAlpha = 1;
}
