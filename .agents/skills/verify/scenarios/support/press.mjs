import { nextFrames } from "./frame-watch.mjs";

export const PRESSED = "matrix(0.97, 0, 0, 0.97, 0, 0)";

export async function waitForTransform(page, locator, value) {
  const handle = await locator.elementHandle();
  return page
    .waitForFunction(([element, expected]) => getComputedStyle(element).transform === expected, [handle, value], { timeout: 2000 })
    .then(() => true, () => false)
    .finally(() => handle.dispose());
}

async function expectChromiumWhenDisabled(page, expect, locator) {
  const disabled = await locator.evaluate((element) => element.matches(':disabled, [aria-disabled="true"]'));
  if (!disabled) return;
  const engine = page.context().browser()?.browserType().name();
  expect(engine === "chromium", `無効なボタンにも :active が付く Chromium で確かめる: ${engine}`);
}

async function watchArrival(locator, type) {
  const handle = await locator.elementHandle();
  const watcher = await handle.evaluateHandle((element, watched) => {
    const controller = new AbortController();
    const state = { arrived: false, stop: () => controller.abort() };
    element.addEventListener(watched, () => { state.arrived = true; }, { capture: true, signal: controller.signal });
    return state;
  }, type);
  await handle.dispose();
  return async () => {
    const arrived = await watcher.evaluate((state) => {
      state.stop();
      return state.arrived;
    });
    await watcher.dispose();
    return arrived;
  };
}

async function centerOf(expect, locator, name) {
  const box = await locator.boundingBox();
  expect(box !== null, `${name} の位置が取れない`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function holdPress(page, expect, locator, name, expected, surface) {
  await locator.scrollIntoViewIfNeeded();
  const center = await centerOf(expect, locator, name);
  const stopWatching = await watchArrival(locator, "click");
  await page.mouse.move(center.x, center.y);
  await page.mouse.down();
  await nextFrames(page);
  const reached = await waitForTransform(page, surface, expected);
  const active = await locator.evaluate((element) => element.matches(":active"));
  const transform = await surface.evaluate((element) => getComputedStyle(element).transform);
  const state = { active, transform };
  const release = async () => {
    await page.mouse.move(0, 0);
    await page.mouse.up();
    return stopWatching();
  };
  return { reached, ...state, release };
}

export async function expectPress({ page, expect, step }, locator, name, { expected, active, surface = locator }, record) {
  if (active) await expectChromiumWhenDisabled(page, expect, locator);
  const pressed = await holdPress(page, expect, locator, name, expected, surface);
  let clicked = false;
  try {
    expect(pressed.active === active, `${name} を押している間の :active が ${active} にならない: ${pressed.active}`);
    expect(pressed.reached && pressed.transform === expected, `${name} を押している間の transform が ${expected} にならない: ${pressed.transform}`);
    await step(record.label, { screen: record.screen, fullPage: false });
  } finally {
    clicked = await pressed.release();
  }
  expect(!clicked, `${name} を押して外で離したのに click が届いた`);
  const back = await waitForTransform(page, surface, "none");
  expect(back, `${name} を離したあと transform が none に戻らない`);
}

export async function pressDisabled({ page, expect }, button, name) {
  expect(await button.evaluate((element) => element.matches(":disabled")), `${name} が無効になっていない`);
  await button.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
  const center = await centerOf(expect, button, name);
  const stopWatching = await watchArrival(button, "pointerdown");
  await page.mouse.click(center.x, center.y);
  expect(await stopWatching(), `${name} を押したが、別の要素に覆われていて届かなかった`);
}
