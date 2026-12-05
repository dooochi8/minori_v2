export const feature = "home-shell";
export const screens = ["login", "not-found", "home"];

const PRESSED = "matrix(0.97, 0, 0, 0.97, 0, 0)";
const PRESS_TRANSITION = "transform 0.12s cubic-bezier(0.23, 1, 0.32, 1)";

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

async function holdPress(page, expect, locator, name, expected) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  expect(box !== null, `${name} の位置が取れない`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await nextFrames(page);
  const reached = await waitForTransform(page, locator, expected);
  const state = await locator.evaluate((element) => ({ active: element.matches(":active"), transform: getComputedStyle(element).transform }));
  const release = async () => {
    await page.mouse.move(0, 0);
    await page.mouse.up();
  };
  return { reached, ...state, release };
}

async function transitionOf(locator) {
  return locator.evaluate((element) => {
    const style = getComputedStyle(element);
    const properties = style.transitionProperty.split(", ");
    const index = properties.indexOf("transform");
    if (index < 0) return null;
    const pick = (list) => {
      const values = list.split(/,\s*(?![^()]*\))/u);
      return values[index % values.length];
    };
    return `transform ${pick(style.transitionDuration)} ${pick(style.transitionTimingFunction)}`;
  });
}

async function expectPress({ page, expect, step }, locator, name, { expected, active }, record) {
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

export default async function buttonPress({ page, step, login, account, options, expect }) {
  const tools = { page, expect, step };
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/login");
  const submit = page.getByRole("button", { name: "ログイン", exact: true });
  await submit.waitFor();
  const submitTransition = await transitionOf(submit);
  expect(submitTransition === PRESS_TRANSITION, `login › ボタン「ログイン」の transform の動きがナビと違う: ${submitTransition}`);
  await expectPress(tools, submit, "login › ボタン「ログイン」", { expected: PRESSED, active: true }, { label: "login › ボタン「ログイン」を押している間 → scale(0.97)、transform 120ms cubic-bezier(0.23, 1, 0.32, 1)", screen: "login" });

  await page.goto("/does-not-exist");
  const backHome = page.getByRole("link", { name: "ホームへ戻る" });
  await backHome.waitFor();
  const linkTransition = await transitionOf(backHome);
  expect(linkTransition === PRESS_TRANSITION, `not-found › リンク「ホームへ戻る」の transform の動きがナビと違う: ${linkTransition}`);
  await expectPress(tools, backHome, "not-found › リンク「ホームへ戻る」", { expected: PRESSED, active: true }, { label: "not-found › リンク「ホームへ戻る」（primary-link）を押している間 → scale(0.97)", screen: "not-found" });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/login");
  await submit.waitFor();
  await expectPress(tools, submit, "reduced-motion の login › ボタン「ログイン」", { expected: "none", active: true }, { label: "reduced-motion で login › ボタン「ログイン」を押している間 → 縮まない", screen: "login" });

  await page.emulateMedia({ reducedMotion: "no-preference" });
  const user = account(options.as);
  expect(user.verified, "seed-user --verified で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await page.goto("/");
  const preparing = page.getByRole("button", { name: "準備中" }).first();
  await preparing.waitFor();
  expect(await preparing.isDisabled(), "home › ボタン「準備中」が無効になっていない");
  await expectPress(tools, preparing, "無効な home › ボタン「準備中」", { expected: "none", active: true }, { label: "無効な home › ボタン「準備中」を押している間 → 縮まない", screen: "home" });
}
