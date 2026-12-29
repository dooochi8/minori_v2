import { runAndArm } from "./frame-watch.mjs";

const WATCH = { limitMs: 8_000, quietMs: 600, restFrames: 12 };

async function startJellyWatch(icon) {
  const handle = await icon.elementHandle();
  try {
    return await handle.evaluateHandle((element, { limitMs, quietMs, restFrames }) => {
      const pose = () => [...element.querySelectorAll("[transform], [opacity]")].map((part) => `${part.getAttribute("transform")}/${part.getAttribute("opacity")}`).join(" ");
      const atRest = pose();
      const watch = { movedFrames: 0, returned: false, done: false, armedAt: null };
      let rest = 0;
      const sample = (now) => {
        const moved = pose() !== atRest;
        if (moved) watch.movedFrames += 1;
        rest = moved ? 0 : rest + 1;
        const sinceArmed = watch.armedAt === null ? 0 : now - watch.armedAt;
        watch.returned = watch.movedFrames > 0 && rest >= restFrames;
        const quietWithoutMove = watch.movedFrames === 0 && sinceArmed >= quietMs;
        if (watch.returned || quietWithoutMove || sinceArmed >= limitMs) watch.done = true;
        else requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
      return watch;
    }, WATCH);
  } finally {
    await handle.dispose();
  }
}

export async function watchJelly(icon, act) {
  const watch = await startJellyWatch(icon);
  try {
    await runAndArm(watch, act);
    await icon.page().waitForFunction((state) => state.done, watch);
    return await watch.evaluate(({ movedFrames, returned }) => ({ movedFrames, returned }));
  } finally {
    await watch.dispose();
  }
}

export async function expectJelly(expect, icon, name, moves, act) {
  const watched = await watchJelly(icon, act);
  const kept = moves ? watched.movedFrames >= 5 && watched.returned : watched.movedFrames === 0;
  expect(kept, `${name}: 絵は${moves ? "動いて元の形へ戻る" : "動かない"}はず: ${JSON.stringify(watched)}`);
  return watched;
}

export async function mousePress(page, button) {
  await button.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
  const box = await button.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.up();
}
