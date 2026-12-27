import { runFrames } from "../../platform/frame-loop";
import type { Viewport } from "./geometry";
import { layOutOrchard, type OrchardLayout } from "./layout";
import { clamp01 } from "./math";
import { renderOrchard } from "./renderer";
import { MARK_FADE_START, ORCHARD_DURATION_MS } from "./timeline";

export const ORCHARD_MARK_SRC = "/brand/minori-mark-large.webp";

type OrchardPlayback = { readonly signal: AbortSignal; readonly onEnd: () => void };

function viewportOf(canvas: HTMLCanvasElement): Viewport {
  return { width: Math.max(1, canvas.clientWidth), height: Math.max(1, canvas.clientHeight) };
}

function sameSize(first: Viewport, second: Viewport): boolean {
  return first.width === second.width && first.height === second.height;
}

function prepareCanvas(canvas: HTMLCanvasElement, viewport: Viewport): OrchardLayout | null {
  const layout = layOutOrchard(viewport, window.devicePixelRatio);
  if (layout === null) return null;
  canvas.width = Math.max(1, Math.round(viewport.width * layout.pixelRatio));
  canvas.height = Math.max(1, Math.round(viewport.height * layout.pixelRatio));
  return layout;
}

function startOrchard(canvas: HTMLCanvasElement, { signal, onEnd }: OrchardPlayback): void {
  const context = canvas.getContext("2d");
  let layout = context === null ? null : prepareCanvas(canvas, viewportOf(canvas));
  if (context === null || layout === null) {
    onEnd();
    return;
  }
  const tone = getComputedStyle(canvas).colorScheme === "dark" ? "dark" : "light";
  let lastViewport = layout.viewport;
  let loadedMark: HTMLImageElement | null = null;
  let markForFade: HTMLImageElement | null = null;
  const image = new Image();
  image.src = ORCHARD_MARK_SRC;
  void image.decode().then(() => { loadedMark = image; }, () => undefined);

  const cancel = runFrames((elapsedMs) => {
    const time = clamp01(elapsedMs / ORCHARD_DURATION_MS);
    const viewport = viewportOf(canvas);
    const hasSettled = sameSize(viewport, lastViewport);
    lastViewport = viewport;
    if (layout !== null && hasSettled && !sameSize(viewport, layout.viewport)) layout = prepareCanvas(canvas, viewport);
    if (layout === null) {
      onEnd();
      return "stop";
    }
    if (time < MARK_FADE_START) markForFade = loadedMark;
    renderOrchard(context, layout, markForFade, tone, time);
    if (time < 1) return "continue";
    onEnd();
    return "stop";
  });
  signal.addEventListener("abort", cancel, { once: true });
}

export function playOrchard(canvas: HTMLCanvasElement, playback: OrchardPlayback): void {
  try {
    startOrchard(canvas, playback);
  } catch {
    playback.onEnd();
  }
}
