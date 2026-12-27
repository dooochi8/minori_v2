import { runFrames, type FrameClock } from "../../platform/frame-loop";
import { layOutOrchard, type OrchardLayout } from "./layout";
import { clamp01 } from "./math";
import { renderOrchard } from "./renderer";
import type { Viewport } from "./scenery";
import { MARK_FADE_START, ORCHARD_DURATION_MS } from "./timeline";

export const ORCHARD_MARK_SRC = "/brand/minori-mark-large.webp";

export type OrchardPlayback = { readonly signal: AbortSignal; readonly onEnd: () => void; readonly clock?: FrameClock };

function viewportOf(canvas: HTMLCanvasElement): Viewport {
  return { width: Math.max(1, canvas.clientWidth), height: Math.max(1, canvas.clientHeight) };
}

function prepareCanvas(canvas: HTMLCanvasElement, viewport: Viewport): OrchardLayout | null {
  const layout = layOutOrchard(viewport, window.devicePixelRatio);
  if (layout === null) return null;
  canvas.width = Math.max(1, Math.round(viewport.width * layout.pixelRatio));
  canvas.height = Math.max(1, Math.round(viewport.height * layout.pixelRatio));
  return layout;
}

export function playOrchard(canvas: HTMLCanvasElement, { signal, onEnd, clock }: OrchardPlayback): void {
  const context = canvas.getContext("2d");
  let layout = context === null ? null : prepareCanvas(canvas, viewportOf(canvas));
  if (context === null || layout === null) {
    onEnd();
    return;
  }
  const tone = getComputedStyle(canvas).colorScheme === "dark" ? "dark" : "light";
  let loadedMark: HTMLImageElement | null = null;
  let markForFade: HTMLImageElement | null = null;
  const image = new Image();
  image.src = ORCHARD_MARK_SRC;
  void image.decode().then(() => { loadedMark = image; }, () => undefined);

  const cancel = runFrames((elapsedMs) => {
    const time = clamp01(elapsedMs / ORCHARD_DURATION_MS);
    const viewport = viewportOf(canvas);
    if (layout !== null && (layout.viewport.width !== viewport.width || layout.viewport.height !== viewport.height)) {
      layout = prepareCanvas(canvas, viewport);
    }
    if (layout === null) {
      onEnd();
      return "stop";
    }
    if (time < MARK_FADE_START) markForFade = loadedMark;
    renderOrchard(context, layout, markForFade, tone, time);
    if (time < 1) return "continue";
    onEnd();
    return "stop";
  }, clock);
  signal.addEventListener("abort", cancel, { once: true });
}
