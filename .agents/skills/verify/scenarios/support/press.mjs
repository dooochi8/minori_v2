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

async function watchClicks(locator) {
  const handle = await locator.elementHandle();
  const watcher = await handle.evaluateHandle((element) => {
    const controller = new AbortController();
    const state = { clicked: false, stop: () => controller.abort() };
    element.addEventListener("click", () => { state.clicked = true; }, { capture: true, signal: controller.signal });
    return state;
  });
  await handle.dispose();
  return async () => {
    const clicked = await watcher.evaluate((state) => {
      state.stop();
      return state.clicked;
    });
    await watcher.dispose();
    return clicked;
  };
}

async function holdPress(page, expect, locator, name, expected, surface) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  expect(box !== null, `${name} の位置が取れない`);
  const stopWatching = await watchClicks(locator);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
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

export async function pressDisabled(page, expect, button, name) {
  expect(await button.isDisabled(), `${name} は無効のはず。押せるボタンは、押せるようになるのを待つ locator.click() で押す`);
  await button.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
  const box = await button.boundingBox();
  expect(box !== null, `${name} の位置が取れない`);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}
