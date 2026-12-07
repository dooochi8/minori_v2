export const PRESSED = "matrix(0.97, 0, 0, 0.97, 0, 0)";

function nextFrames(page) {
  return page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function waitForTransform(page, locator, value) {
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

async function holdPress(page, expect, locator, name, expected) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  expect(box !== null, `${name} の位置が取れない`);
  const stopWatching = await watchClicks(locator);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await nextFrames(page);
  const reached = await waitForTransform(page, locator, expected);
  const state = await locator.evaluate((element) => ({ active: element.matches(":active"), transform: getComputedStyle(element).transform }));
  const release = async () => {
    await page.mouse.move(0, 0);
    await page.mouse.up();
    return stopWatching();
  };
  return { reached, ...state, release };
}

export async function expectPress({ page, expect, step }, locator, name, { expected, active }, record) {
  if (active) await expectChromiumWhenDisabled(page, expect, locator);
  const pressed = await holdPress(page, expect, locator, name, expected);
  let clicked = false;
  try {
    expect(pressed.active === active, `${name} を押している間の :active が ${active} にならない: ${pressed.active}`);
    expect(pressed.reached && pressed.transform === expected, `${name} を押している間の transform が ${expected} にならない: ${pressed.transform}`);
    await step(record.label, { screen: record.screen, fullPage: false });
  } finally {
    clicked = await pressed.release();
  }
  expect(!clicked, `${name} を押して外で離したのに click が届いた`);
  const back = await waitForTransform(page, locator, "none");
  expect(back, `${name} を離したあと transform が none に戻らない`);
}
