const WATCH_MS = 1800;

export async function watchJelly(icon, act) {
  const handle = await icon.elementHandle();
  const watch = await handle.evaluateHandle((element, limitMs) => {
    const pose = () => [...element.querySelectorAll("[transform], [opacity]")].map((part) => `${part.getAttribute("transform")}/${part.getAttribute("opacity")}`).join(" ");
    const state = { rest: pose(), moved: [], frames: 0, done: false };
    const startedAt = performance.now();
    const sample = (now) => {
      state.frames += 1;
      if (pose() !== state.rest) state.moved.push(Math.round(now - startedAt));
      if (now - startedAt < limitMs) requestAnimationFrame(sample);
      else state.done = true;
    };
    requestAnimationFrame(sample);
    return state;
  }, WATCH_MS);
  try {
    await act();
    await icon.page().waitForFunction((state) => state.done, watch);
    const { moved, frames } = await watch.evaluate((state) => state);
    return { movedFrames: moved.length, frames, firstMoveMs: moved[0] ?? null, lastMoveMs: moved.at(-1) ?? null };
  } finally {
    await watch.dispose();
    await handle.dispose();
  }
}

export async function expectJelly(expect, icon, name, moves, act) {
  const watched = await watchJelly(icon, act);
  expect(watched.frames >= 10, `${name}: 動きを数えるフレームが足りない: ${JSON.stringify(watched)}`);
  expect(moves ? watched.movedFrames >= 5 && watched.lastMoveMs < WATCH_MS - 100 : watched.movedFrames === 0, `${name}: 絵は${moves ? "動いて元の形へ戻る" : "動かない"}はず: ${JSON.stringify(watched)}`);
  return watched;
}

export async function mousePress(page, button) {
  await button.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
  const box = await button.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.up();
}
