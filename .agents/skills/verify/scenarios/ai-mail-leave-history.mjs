export const feature = "ai-compose";
export const screens = ["mail", "home"];

const ORIGINAL_EMAIL = "来週の遠足は雨天の場合、園内活動に変わりますか。";
const LEAVE_DIALOG = "入力内容を破棄しますか？";

function isFocused(locator) {
  return locator.evaluate((element) => element === document.activeElement);
}

function focusLeftBody(page) {
  return page.evaluate(() => document.activeElement !== null && document.activeElement !== document.body);
}

export default async function aiMailLeaveHistory({ page, step, login, signedInHome, seed, expect }) {
  const user = await seed({ verified: true, garden: "検証かえで園", role: "owner", name: "検証 戻る操作" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const unexpectedDialogs = [];
  page.on("dialog", async (dialog) => {
    unexpectedDialogs.push(`${dialog.type()}: ${dialog.message()}`);
    await dialog.dismiss();
  });

  const heading = page.getByRole("heading", { name: "メール返信を整える", exact: true });
  const originalEmail = page.getByLabel("受信したメール");
  const leave = page.getByRole("dialog", { name: LEAVE_DIALOG });
  const onMail = () => new URL(page.url()).pathname === "/ai/mail";

  await page.getByRole("main").getByRole("link", { name: "入力画面を開く" }).and(page.locator('[href="/ai/mail"]')).click();
  await heading.waitFor();
  await originalEmail.fill(ORIGINAL_EMAIL);
  await page.goBack();
  await leave.waitFor();
  expect(await isFocused(leave.getByRole("button", { name: "編集を続ける", exact: true })), "確認ダイアログの最初のフォーカスは「編集を続ける」のはず");
  await step("home からカードで mail を開いて入力し、ブラウザの戻る → 確認ダイアログ、フォーカスは「編集を続ける」", { screen: "mail" });

  await page.keyboard.press("Escape");
  await leave.waitFor({ state: "hidden" });
  expect(onMail(), `Escape で閉じたら mail に残るはず: ${page.url()}`);
  expect(await originalEmail.inputValue() === ORIGINAL_EMAIL, "Escape で閉じたら入力は残るはず");
  expect(await focusLeftBody(page), "Escape で閉じた後のフォーカスが body に落ちた");
  await step("Escape → ダイアログを閉じて mail に残り、入力もそのまま", { screen: "mail" });

  await page.goBack();
  await leave.waitFor();
  await leave.getByRole("button", { name: "破棄して移動", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await page.locator("#home-title").waitFor();
  await step("もう一度ブラウザの戻る → ボタン「破棄して移動」→ home", { screen: "home" });

  await page.goForward();
  await heading.waitFor();
  expect(await originalEmail.inputValue() === "", "破棄して戻った後に進むと、入力は空のはず");
  await step("ブラウザの進む → mail の入力は空（破棄した入力は戻らない）", { screen: "mail" });

  await page.getByRole("link", { name: "← ホームへ戻る", exact: true }).click();
  await page.locator("#home-title").waitFor();
  await page.goBack();
  await heading.waitFor();
  await originalEmail.fill(ORIGINAL_EMAIL);
  await page.goForward();
  await leave.waitFor();
  await leave.getByRole("button", { name: "編集を続ける", exact: true }).click();
  await leave.waitFor({ state: "hidden" });
  expect(onMail(), `進むを「編集を続ける」で止めたら mail に残るはず: ${page.url()}`);
  expect(await originalEmail.inputValue() === ORIGINAL_EMAIL, "進むを止めたら入力は残るはず");
  await step("mail で入力してブラウザの進む → 確認ダイアログ → ボタン「編集を続ける」→ mail に残り、入力もそのまま", { screen: "mail" });

  await page.evaluate(() => { window.location.hash = "memo"; });
  await page.waitForURL((url) => url.hash === "#memo");
  await page.goBack();
  await page.waitForURL((url) => url.hash === "" && url.pathname === "/ai/mail");
  expect(await originalEmail.inputValue() === ORIGINAL_EMAIL, "hash だけの移動で入力が消えた");
  await page.getByRole("navigation").getByRole("link", { name: "ホーム", exact: true }).first().click();
  await leave.waitFor();
  expect(await leave.count() === 1, "hash だけの移動のあとにナビ「ホーム」で確認ダイアログが1つだけ出るはず");
  await leave.getByRole("button", { name: "編集を続ける", exact: true }).click();
  await leave.waitFor({ state: "hidden" });
  expect(onMail(), `「編集を続ける」で mail に残るはず: ${page.url()}`);
  await step("hash だけを変えて戻る → 入力はそのまま。続くナビ「ホーム」で確認ダイアログが1つだけ出る（hash の移動ではダイアログが開いていなかった）", { screen: "mail" });

  expect(unexpectedDialogs.length === 0, `ブラウザ標準の確認が出た（SPA の移動なのに beforeunload が出た）: ${unexpectedDialogs.join(" / ")}`);
}
