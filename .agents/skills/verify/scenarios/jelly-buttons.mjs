import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";
import { contrastRatio } from "./support/contrast.mjs";
import { expectJelly } from "./support/jelly.mjs";
import { settleMotion } from "./support/motion.mjs";
import { pressDisabled } from "./support/press.mjs";

export const feature = "ai-compose";
export const screens = ["mail", "nurie"];

const WIDTHS = [1280, 320];
const THEMES = ["light", "dark"];
const MIN_BUTTON_HEIGHT = 44;
const MIN_MARK_CONTRAST = 3;

async function confirmInputs(page) {
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
}

async function setClipboard(page, works) {
  await page.evaluate((accept) => {
    Object.defineProperty(navigator.clipboard, "writeText", { configurable: true, value: () => accept ? Promise.resolve() : Promise.reject(new DOMException("検証用", "NotAllowedError")) });
  }, works);
}

async function markColors(copy) {
  return copy.locator(".jelly-done-mark[data-done]").evaluate((mark) => {
    let surface = mark;
    while (surface.parentElement !== null && getComputedStyle(surface).backgroundColor === "rgba(0, 0, 0, 0)") surface = surface.parentElement;
    const painted = [...mark.querySelectorAll('.jelly-icon [fill^="#"], .jelly-icon [stroke^="#"]')].map((part) => (part.getAttribute("fill")?.startsWith("#") ? getComputedStyle(part).fill : getComputedStyle(part).stroke));
    return { mark: getComputedStyle(mark).color, surface: getComputedStyle(surface).backgroundColor, painted: [...new Set(painted)] };
  });
}

export default async function jellyButtons({ page, run, step, login, signedInHome, seed, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic` か `launch --ai-env` で起動した run が必要");
  const user = await seed({ verified: true, garden: "検証ゼリー園", role: "owner", name: "検証 ゼリーの動き" });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  await page.goto("/ai/nurie");
  await COMPOSE_FILLS.nurie(page);
  await confirmInputs(page);
  const draw = page.getByRole("button", { name: "ぬりえを生成", exact: true });
  const drawn = await expectJelly(expect, draw.locator(".jelly-icon"), "nurie › ぬりえを生成", true, () => draw.click());
  await step(`nurie › ボタン「ぬりえを生成」→ 絵が弾む（${drawn.movedFrames}フレーム）`, { screen: "nurie" });
  await page.waitForURL((url) => url.searchParams.has("runId"));

  await page.goto("/ai/mail");
  await COMPOSE_FILLS.mail(page);
  const generate = page.getByRole("button", { name: "返信文面を生成", exact: true });
  await expectJelly(expect, generate.locator(".jelly-icon"), "mail › 確認前の無効な「返信文面を生成」", false, () => pressDisabled({ page, expect }, generate, "確認前の「返信文面を生成」"));
  await step("mail › 確認前の無効な「返信文面を生成」を押す → 鉛筆は動かない", { screen: "mail" });
  await confirmInputs(page);
  const wrote = await expectJelly(expect, generate.locator(".jelly-icon"), "mail › 返信文面を生成", true, () => generate.click());
  await step(`mail › ボタン「返信文面を生成」→ 鉛筆が弾む（${wrote.movedFrames}フレーム）`, { screen: "mail" });

  const editor = page.getByRole("region", { name: "下書きの編集と保存" });
  const draftSaved = editor.getByText("下書きを保存しました。", { exact: true });
  await draftSaved.waitFor({ timeout: 60_000 });
  await settleMotion(page);
  const keep = editor.getByRole("button", { name: "版を保存", exact: true });
  const share = editor.getByRole("button", { name: "園内に共有", exact: true });
  const copy = editor.getByRole("button", { name: "件名をコピー", exact: true });
  const doneIcon = copy.locator(".copy-label__done .jelly-icon");
  const doneMark = copy.locator(".jelly-done-mark[data-done]");

  await expectJelly(expect, keep.locator(".jelly-icon"), "mail › 版を保存", true, () => keep.click());
  await step("mail › ボタン「版を保存」→ 旗が弾む", { screen: "mail" });
  await editor.getByText("保存した版 1/20", { exact: false }).waitFor();

  const failCopy = async () => {
    await setClipboard(page, false);
    await expectJelly(expect, doneIcon, "mail › コピーできなかった「件名をコピー」", false, async () => {
      await copy.click();
      await editor.getByText("コピーできませんでした。本文を選択してコピーしてください。", { exact: true }).waitFor();
    });
    expect(await doneMark.count() === 0, "コピーできなかったときはチェックを出さないはず");
    await setClipboard(page, true);
  };
  await failCopy();
  await step("mail › コピーできなかった「件名をコピー」→ チェックに変わらない", { screen: "mail" });

  for (const theme of THEMES) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "no-preference" });
    await settleMotion(page);
    await expectJelly(expect, doneIcon, `${theme}: mail › 件名をコピー`, true, async () => {
      await copy.click();
      await doneMark.waitFor();
    });
    await page.mouse.move(0, 0);
    await settleMotion(page);
    const colors = await markColors(copy);
    const ratio = contrastRatio(colors.mark, colors.surface);
    expect(colors.painted.length === 1 && colors.painted[0] === colors.mark, `${theme}: アイコンは印と同じ1色で描くはず: ${JSON.stringify(colors)}`);
    expect(ratio >= MIN_MARK_CONTRAST, `${theme}: チェックと面のコントラストが ${ratio.toFixed(2)}:1`);
    await step(`${theme}: mail › ボタン「件名をコピー」→ コピーできたときだけ、絵が一度チェックになって成功の色で残る（面との比 ${ratio.toFixed(2)}:1）`, { screen: "mail", fullPage: false });
    await failCopy();
  }
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });

  await expectJelly(expect, share.locator(".jelly-icon"), "mail › キーボードの「園内に共有」", false, () => share.press("Enter"));
  await editor.getByText("共有しました。", { exact: false }).waitFor();
  const shareWithAdmins = editor.getByRole("button", { name: "管理者に共有", exact: true });
  await expectJelly(expect, shareWithAdmins.locator(".jelly-icon"), "mail › 管理者に共有", true, () => shareWithAdmins.click());
  await draftSaved.waitFor();
  await step("mail › 「園内に共有」をキーボードで押す → 共有でき、紙飛行機は動かない。「管理者に共有」をマウスで押すと弾む", { screen: "mail" });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expectJelly(expect, keep.locator(".jelly-icon"), "reduce: mail › 版を保存", false, () => keep.click());
  await editor.getByText("保存した版 2/20", { exact: false }).waitFor();
  await copy.click();
  await doneMark.locator(".jelly-done-mark__check").waitFor();
  await step("reduced-motion の mail › 絵は動かず、コピーできたら静止したチェックが出る", { screen: "mail" });

  await page.emulateMedia({ reducedMotion: "no-preference" });
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    await settleMotion(page);
    const layout = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      buttons: [...document.querySelectorAll("button:has(.jelly-icon)")].filter((button) => button.checkVisibility()).map((button) => ({ name: button.textContent.trim(), height: button.getBoundingClientRect().height, clipped: button.scrollWidth > button.clientWidth + 1 })),
    }));
    const broken = layout.buttons.filter((button) => button.height < MIN_BUTTON_HEIGHT || button.clipped);
    expect(layout.buttons.length > 0 && broken.length === 0 && layout.overflow <= 0, `幅${width}px: Jelly の付いたボタンは高さ${MIN_BUTTON_HEIGHT}px以上で、はみ出さないはず: ${JSON.stringify({ broken, overflow: layout.overflow })}`);
    await step(`幅${width}px: Jelly の付いた${layout.buttons.length}個のボタンが高さ${MIN_BUTTON_HEIGHT}px以上で収まる`, { screen: "mail" });
  }
}
