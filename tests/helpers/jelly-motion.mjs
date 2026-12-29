import { MinEvent, runFrame } from "./min-dom.mjs";

const FRAME_MS = 16;
const WATCHED_FRAMES = 120;

export function jellyIcon(element) {
  const icon = element.querySelector(".jelly-icon");
  if (icon === null) throw new Error("Jelly のアイコンがない");
  return icon;
}

function pose(icon) {
  return icon.querySelectorAll("[transform],[opacity]").map((part) => `${part.getAttribute("transform")}/${part.getAttribute("opacity")}`).join(" ");
}

function watchedPoses(icon) {
  const startedAt = performance.now();
  return Array.from({ length: WATCHED_FRAMES }, (_, index) => {
    runFrame(startedAt + (index + 1) * FRAME_MS);
    return pose(icon);
  });
}

export function movedFrames(icon, act) {
  const rest = pose(icon);
  act();
  return watchedPoses(icon).filter((shown) => shown !== rest).length;
}

export function movedFramesSinceShown(icon) {
  const poses = watchedPoses(icon);
  return poses.filter((shown) => shown !== poses.at(-1)).length;
}

export function send(button, type, detail) {
  button.dispatchEvent(Object.assign(new MinEvent(type, { bubbles: true }), { isTrusted: true, button: 0, isPrimary: true, pointerId: 1, detail }));
}

export function press(button) {
  send(button, "pointerdown", 0);
  send(button, "pointerup", 0);
  if (!button.matches(":disabled")) send(button, "click", 1);
}

export function reduceMotion(t) {
  const matchMedia = window.matchMedia;
  window.matchMedia = (query) => ({ ...matchMedia(query), matches: true });
  t.after(() => { window.matchMedia = matchMedia; });
}

export function mounter({ act, createRoot }) {
  return async function mount(t, element) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const show = (next) => act(() => { root.render(next); });
    let open = true;
    const close = async () => {
      if (!open) return;
      open = false;
      await act(async () => { root.unmount(); });
      container.remove();
    };
    t.after(close);
    await show(element);
    return { container, show, close };
  };
}
