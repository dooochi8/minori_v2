import { MOVING_PROPERTY, keyframeProperties, motionSeen, recordMotion, seconds } from "./support/motion.mjs";
import { totp, wrongCode } from "./support/totp.mjs";

export const feature = "auth";
export const screens = ["settings", "login", "home"];

export default async function authTwoFactor({ page, context, step, login, signedInHome, seed, expect }) {
  const user = await seed({ verified: true, name: "2段階 検証" });

  expect((await login(user)) === 200, "ログインAPIは200のはず");
  await signedInHome();
  await page.goto("/settings");
  const card = page.getByRole("region", { name: "2段階認証" });
  await card.getByText("無効", { exact: true }).waitFor();
  await card.scrollIntoViewIfNeeded();
  await step("settings › カード「2段階認証」は無効で始まる", { screen: "settings" });

  const setup = card.getByRole("button", { name: "2段階認証を設定する", exact: true });
  expect(await setup.isDisabled(), "パスワードを入れるまで「2段階認証を設定する」は押せないはず");
  await card.getByLabel("現在のパスワード", { exact: true }).fill(user.password);
  await setup.click();
  const keyText = await card.getByLabel("設定キー").textContent();
  const setupKey = (keyText ?? "").trim();
  expect(/^[A-Z2-7 ]{20,}$/u.test(setupKey), `設定キーが base32 で出るはず: ${setupKey.length}文字`);
  const recoveryCodes = await card.getByRole("list", { name: "回復コード" }).getByRole("listitem").allTextContents();
  expect(recoveryCodes.length === 10, `回復コードは10個のはず: ${recoveryCodes.length}`);
  const link = await card.getByRole("link", { name: "この端末の認証アプリで開く" }).getAttribute("href");
  expect(link?.startsWith("otpauth://totp/minori:") === true, "認証アプリのリンクは otpauth のはず");
  await step("settings › パスワードで再認証 → 設定キーと回復コード10個を表示", { screen: "settings" });

  const confirmCode = card.getByLabel("認証アプリの6桁のコード", { exact: true });
  const confirmButton = card.getByRole("button", { name: "コードを確認して有効にする", exact: true });
  const shakeFrames = await keyframeProperties(page, "two-factor-shake-even");
  expect(shakeFrames.some((property) => MOVING_PROPERTY.test(property)) && JSON.stringify(shakeFrames) === JSON.stringify(await keyframeProperties(page, "two-factor-shake-odd")), `揺れの2本のキーフレームは同じ位置の動きのはず: ${JSON.stringify(shakeFrames)}`);
  await recordMotion(page, "input", "data-rejected");
  await confirmCode.fill(wrongCode(setupKey));
  await confirmButton.click();
  await card.getByRole("alert").filter({ hasText: "コードが正しくありません" }).waitFor();
  await step("settings › 違うコード → role=alert で拒否し、設定キーは出たまま", { screen: "settings" });

  await confirmCode.fill("12345");
  await confirmButton.click();
  await card.getByRole("alert").filter({ hasText: "コードの形式を確認してください。" }).waitFor();
  const shakes = await motionSeen(page);
  expect(shakes.length === 2 && shakes[0].mark !== shakes[1].mark, `違うコードと形式の誤りで、続けて2回揺れ直すはず: ${JSON.stringify(shakes)}`);
  expect(shakes.every((entry) => entry.running.some((animation) => animation.name.startsWith("two-factor-shake-")) && seconds(entry.own.duration) >= 0.1 && seconds(entry.own.duration) <= 0.25), `揺れは 100〜250ms で毎回再生されるはず: ${JSON.stringify(shakes)}`);
  await step("settings › 形式の誤り → 入力欄がもう一度揺れる", { screen: "settings" });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await recordMotion(page, "input", "data-rejected");
  await confirmCode.fill(wrongCode(setupKey));
  await confirmButton.click();
  await card.getByRole("alert").filter({ hasText: "コードが正しくありません" }).waitFor();
  const still = await motionSeen(page);
  expect(still.length === 1 && still[0].own.name === "none" && still[0].running.length === 0, `reduce では入力欄を揺らさないはず: ${JSON.stringify(still)}`);
  await step("settings › reduce で違うコード → 入力欄は揺れず枠の色だけ変わる", { screen: "settings" });
  await page.emulateMedia({ reducedMotion: "no-preference" });

  await confirmCode.fill(totp(setupKey));
  await confirmButton.click();
  await card.getByRole("status").filter({ hasText: "2段階認証を有効にしました" }).waitFor();
  await card.getByText("有効", { exact: true }).waitFor();
  expect((await card.getByLabel("設定キー").count()) === 0, "有効にしたあと設定キーは二度と出ないはず");
  await step("settings › 正しいコード → 有効になり、設定キーと回復コードは消える", { screen: "settings" });

  await context.clearCookies();
  expect((await login(user)) === 200, "パスワードの確認は200のはず");
  await page.getByRole("heading", { name: "2段階認証", exact: true }).waitFor();
  const cookies = (await context.cookies()).filter((cookie) => cookie.name.includes("session_token"));
  expect(cookies.length === 0, "コードを入れるまで Session Cookie は出ないはず");
  await step("login › パスワードのあと6桁コードを求め、まだログインしない", { screen: "login" });

  const signInCode = page.getByLabel("認証アプリの6桁のコード", { exact: true });
  await signInCode.fill(wrongCode(setupKey));
  await page.getByRole("button", { name: "確認してログイン", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "コードが正しくありません" }).waitFor();
  await step("login › 違うコード → role=alert で拒否", { screen: "login" });

  await signInCode.fill(totp(setupKey, Date.now() + 30_000));
  await page.getByRole("button", { name: "確認してログイン", exact: true }).click();
  await signedInHome();
  await step("login › 正しいコード → home へ自動で移る", { screen: "home" });

  await context.clearCookies();
  expect((await login(user)) === 200, "パスワードの確認は200のはず");
  await page.getByRole("button", { name: "認証アプリを使えないときは回復コードを使う", exact: true }).click();
  const recoveryField = page.getByLabel("回復コード（例: abcde-12345）", { exact: true });
  await recoveryField.fill(recoveryCodes[0].trim());
  expect(await recoveryField.inputValue() === recoveryCodes[0].trim(), "回復コードの欄に入力したコードが入っていない");
  await step("login › 回復コードに切り替えて入力", { screen: "login" });
  await page.getByRole("button", { name: "確認してログイン", exact: true }).click();
  await signedInHome();
  await step("login › 回復コード → home へ自動で移る", { screen: "home" });

  await page.goto("/settings");
  await card.getByText("有効", { exact: true }).waitFor();
  await card.getByLabel("現在のパスワード", { exact: true }).fill(user.password);
  await card.getByRole("button", { name: "2段階認証を無効にする", exact: true }).click();
  await card.getByRole("status").filter({ hasText: "2段階認証を無効にしました" }).waitFor();
  await card.getByText("無効", { exact: true }).waitFor();
  await step("settings › パスワードで無効にする → ほかの端末はログアウト", { screen: "settings" });
}
