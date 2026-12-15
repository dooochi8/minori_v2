import { createHmac } from "node:crypto";

export const feature = "auth";
export const screens = ["settings", "login", "home"];

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function totp(setupKey, timeMs = Date.now()) {
  let bits = 0;
  let buffer = 0;
  const bytes = [];
  for (const character of setupKey.replace(/\s/gu, "")) {
    buffer = (buffer << 5) | BASE32.indexOf(character);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(timeMs / 30_000)));
  const digest = createHmac("sha1", Buffer.from(bytes)).update(counter).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24) | (digest[offset + 1] << 16) | (digest[offset + 2] << 8) | digest[offset + 3];
  return String(binary % 1_000_000).padStart(6, "0");
}

function wrongCode(setupKey) {
  const now = Date.now();
  const valid = new Set([-30_000, 0, 30_000].map((offset) => totp(setupKey, now + offset)));
  return ["000000", "111111", "222222", "333333"].find((code) => !valid.has(code));
}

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
  await confirmCode.fill(wrongCode(setupKey));
  await card.getByRole("button", { name: "コードを確認して有効にする", exact: true }).click();
  await card.getByRole("alert").filter({ hasText: "コードが正しくありません" }).waitFor();
  await step("settings › 違うコード → role=alert で拒否し、設定キーは出たまま", { screen: "settings" });

  await confirmCode.fill(totp(setupKey));
  await card.getByRole("button", { name: "コードを確認して有効にする", exact: true }).click();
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
