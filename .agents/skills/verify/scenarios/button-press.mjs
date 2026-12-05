export const feature = "home-shell";
export const screens = ["login", "not-found", "home"];

const PRESSED = "matrix(0.97, 0, 0, 0.97, 0, 0)";
const PRESS_TRANSITION = "transform 0.12s cubic-bezier(0.23, 1, 0.32, 1)";

async function holdPress(page, locator, expected) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  const handle = await locator.elementHandle();
  const reached = await page
    .waitForFunction(([element, value]) => getComputedStyle(element).transform === value, [handle, expected], { timeout: 2000 })
    .then(() => true, () => false)
    .finally(() => handle.dispose());
  const transform = reached ? expected : await locator.evaluate((element) => getComputedStyle(element).transform);
  const release = async () => {
    await page.mouse.move(0, 0);
    await page.mouse.up();
  };
  return { transform, release };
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

async function expectPress({ page, expect, step }, locator, name, expected, record) {
  const { transform, release } = await holdPress(page, locator, expected);
  try {
    expect(transform === expected, `${name} を押している間の transform が ${expected} にならない: ${transform}`);
    await step(record.label, { screen: record.screen, fullPage: false });
  } finally {
    await release();
  }
}

export default async function buttonPress({ page, step, login, account, options, expect }) {
  const tools = { page, expect, step };
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/login");
  const submit = page.getByRole("button", { name: "ログイン", exact: true });
  await submit.waitFor();
  const submitTransition = await transitionOf(submit);
  expect(submitTransition === PRESS_TRANSITION, `login › ボタン「ログイン」の transform の動きがナビと違う: ${submitTransition}`);
  await expectPress(tools, submit, "login › ボタン「ログイン」", PRESSED, { label: "login › ボタン「ログイン」を押している間 → scale(0.97)、transform 120ms cubic-bezier(0.23, 1, 0.32, 1)", screen: "login" });

  await page.goto("/does-not-exist");
  const backHome = page.getByRole("link", { name: "ホームへ戻る" });
  await backHome.waitFor();
  const linkTransition = await transitionOf(backHome);
  expect(linkTransition === PRESS_TRANSITION, `not-found › リンク「ホームへ戻る」の transform の動きがナビと違う: ${linkTransition}`);
  await expectPress(tools, backHome, "not-found › リンク「ホームへ戻る」", PRESSED, { label: "not-found › リンク「ホームへ戻る」（primary-link）を押している間 → scale(0.97)", screen: "not-found" });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/login");
  await submit.waitFor();
  await expectPress(tools, submit, "reduced-motion の login › ボタン「ログイン」", "none", { label: "reduced-motion で login › ボタン「ログイン」を押している間 → 縮まない", screen: "login" });

  await page.emulateMedia({ reducedMotion: "no-preference" });
  const user = account(options.as);
  expect(user.verified, "seed-user --verified で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await page.goto("/");
  const preparing = page.getByRole("button", { name: "準備中" }).first();
  await preparing.waitFor();
  expect(await preparing.isDisabled(), "home › ボタン「準備中」が無効になっていない");
  await expectPress(tools, preparing, "無効な home › ボタン「準備中」", "none", { label: "無効な home › ボタン「準備中」を押している間 → 縮まない", screen: "home" });
}
