export const PRESSED = "matrix(0.97, 0, 0, 0.97, 0, 0)";

export function nextFrames(page) {
  return page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

export async function waitForTransform(page, locator, value) {
  const handle = await locator.elementHandle();
  return page
    .waitForFunction(([element, expected]) => getComputedStyle(element).transform === expected, [handle, value], { timeout: 2000 })
    .then(() => true, () => false)
    .finally(() => handle.dispose());
}

export function expectChromiumActiveOnDisabled(page, expect) {
  const engine = page.context().browser()?.browserType().name();
  expect(engine === "chromium", `無効なボタンにも :active が付く Chromium で確かめる: ${engine}`);
}

export async function holdPress(page, expect, locator, name, expected) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  expect(box !== null, `${name} の位置が取れない`);
  await locator.evaluate((element) => {
    element.dataset.verifyPressClicked = "false";
    element.addEventListener("click", () => { element.dataset.verifyPressClicked = "true"; }, { once: true, capture: true });
  });
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await nextFrames(page);
  const reached = await waitForTransform(page, locator, expected);
  const state = await locator.evaluate((element) => ({ active: element.matches(":active"), transform: getComputedStyle(element).transform }));
  const release = async () => {
    await page.mouse.move(0, 0);
    await page.mouse.up();
    const clicked = await locator.evaluate((element) => {
      const value = element.dataset.verifyPressClicked;
      delete element.dataset.verifyPressClicked;
      return value;
    });
    expect(clicked === "false", `${name} を押して外で離したのに click が届いた`);
  };
  return { reached, ...state, release };
}

export async function expectPress({ page, expect, step }, locator, name, { expected, active }, record) {
  const pressed = await holdPress(page, expect, locator, name, expected);
  try {
    expect(pressed.active === active, `${name} を押している間の :active が ${active} にならない: ${pressed.active}`);
    expect(pressed.reached && pressed.transform === expected, `${name} を押している間の transform が ${expected} にならない: ${pressed.transform}`);
    await step(record.label, { screen: record.screen, fullPage: false });
  } finally {
    await pressed.release();
  }
  const back = await waitForTransform(page, locator, "none");
  expect(back, `${name} を離したあと transform が none に戻らない`);
}
