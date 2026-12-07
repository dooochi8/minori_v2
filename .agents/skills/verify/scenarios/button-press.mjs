export const feature = "home-shell";
export const screens = ["not-found", "login", "home"];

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

async function expectNotShrunkWhen(tools, locator, name, attributes, record) {
  const original = await locator.evaluate((element) => ({ disabled: element.hasAttribute("disabled"), ariaDisabled: element.getAttribute("aria-disabled") }));
  await locator.evaluate((element, { disabled, ariaDisabled }) => {
    element.toggleAttribute("disabled", disabled);
    if (ariaDisabled === null) element.removeAttribute("aria-disabled");
    else element.setAttribute("aria-disabled", ariaDisabled);
  }, attributes);
  try {
    await expectPress(tools, locator, name, { expected: "none", active: true }, record);
  } finally {
    await locator.evaluate((element, { disabled, ariaDisabled }) => {
      element.toggleAttribute("disabled", disabled);
      if (ariaDisabled === null) element.removeAttribute("aria-disabled");
      else element.setAttribute("aria-disabled", ariaDisabled);
    }, original);
  }
}

export default async function buttonPress({ page, step, login, account, options, expect }) {
  const tools = { page, expect, step };
  await page.emulateMedia({ reducedMotion: "no-preference" });

  await page.goto("/does-not-exist");
  const backHome = page.getByRole("link", { name: "ホームへ戻る" });
  await backHome.waitFor();
  const backHomeTransition = await transitionOf(backHome);
  expect(backHomeTransition === PRESS_TRANSITION, `not-found › リンク「ホームへ戻る」の transform の動きがナビと違う: ${backHomeTransition}`);

  await page.goto("/login");
  const submit = page.getByRole("button", { name: "ログイン", exact: true });
  await submit.waitFor();
  const submitTransition = await transitionOf(submit);
  expect(submitTransition === PRESS_TRANSITION, `login › ボタン「ログイン」の transform の動きがナビと違う: ${submitTransition}`);
  await expectPress(tools, submit, "login › ボタン「ログイン」", { expected: PRESSED, active: true }, { label: "login › ボタン「ログイン」を押している間 → scale(0.97)、transform 120ms cubic-bezier(0.23, 1, 0.32, 1)", screen: "login" });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await submit.waitFor();
  await expectPress(tools, submit, "reduced-motion の login › ボタン「ログイン」", { expected: "none", active: true }, { label: "reduced-motion で login › ボタン「ログイン」を押している間 → 縮まない", screen: "login" });

  await page.emulateMedia({ reducedMotion: "no-preference" });
  const user = account(options.as);
  expect(user.verified, "seed-user --verified で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await page.goto("/login");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();
  const goHome = page.getByRole("link", { name: "ホームへ進む" });
  await goHome.waitFor();
  expect(await goHome.evaluate((element) => element.closest(".session-entry") === null), "login › リンク「ホームへ進む」が .session-entry の中にあり、primary-link の規則を確かめられない");
  const goHomeTransition = await transitionOf(goHome);
  expect(goHomeTransition === PRESS_TRANSITION, `login › リンク「ホームへ進む」の transform の動きがナビと違う: ${goHomeTransition}`);
  await expectPress(tools, goHome, "login › リンク「ホームへ進む」", { expected: PRESSED, active: true }, { label: "ログイン後の login › リンク「ホームへ進む」（primary-link、.session-entry の外）を押している間 → scale(0.97)", screen: "login" });

  await page.goto("/");
  const preparing = page.getByRole("button", { name: "準備中" }).first();
  await preparing.waitFor();
  expect(await preparing.isDisabled(), "home › ボタン「準備中」が無効になっていない");
  await expectPress(tools, preparing, "無効な home › ボタン「準備中」", { expected: "none", active: true }, { label: "無効な home › ボタン「準備中」を押している間 → 縮まない", screen: "home" });
  await expectNotShrunkWhen(tools, preparing, "disabled だけの home › ボタン「準備中」", { disabled: true, ariaDisabled: null }, { label: "home › ボタン「準備中」を disabled だけにして押している間 → 縮まない", screen: "home" });
  await expectNotShrunkWhen(tools, preparing, "aria-disabled だけの home › ボタン「準備中」", { disabled: false, ariaDisabled: "true" }, { label: "home › ボタン「準備中」を aria-disabled=\"true\" だけにして押している間 → 縮まない", screen: "home" });
}
