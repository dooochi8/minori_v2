import { randomUUID } from "node:crypto";

import { withOpenedTab } from "./support/tabs.mjs";

export const feature = "auth";
export const screens = ["register", "legal", "verify-email", "login", "settings", "home"];

const CONSENT_LABEL = "利用規約とプライバシーポリシーに同意します";
const LEGAL_DOCUMENTS = Object.freeze([
  { link: "利用規約", title: "利用規約", path: "/legal/terms", firstSection: "第1条（この規約について）" },
  { link: "プライバシーポリシー", title: "プライバシーポリシー", path: "/legal/privacy", firstSection: "1. 運営者" },
]);

export default async function authConsent({ page, context, run, step, login, signedInHome, outbox, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const user = { email: `consent-${randomUUID()}@example.invalid`, password: "verify-only-password-563" };

  await page.goto("/register");
  await page.getByLabel("お名前", { exact: true }).fill("同意ユーザー");
  await page.getByLabel("メールアドレス", { exact: true }).fill(user.email);
  await page.getByLabel("パスワード", { exact: true }).fill(user.password);
  const consentBox = page.getByRole("checkbox", { name: CONSENT_LABEL });
  expect(!(await consentBox.isChecked()), "同意のチェックは既定で外れているはず");
  await step("register › 同意のチェックは既定で未選択", { screen: "register" });

  for (const document of LEGAL_DOCUMENTS) {
    const link = page.getByRole("group", { name: "利用規約とプライバシーポリシー" }).getByRole("link", { name: document.link, exact: true });
    await withOpenedTab(context, () => link.click(), async (legalPage) => {
      await legalPage.getByRole("heading", { level: 1, name: document.title, exact: true }).waitFor();
      expect(new URL(legalPage.url()).pathname === document.path, `同意リンクは ${document.path} を開くはず: ${legalPage.url()}`);
      const shown = await legalPage.locator("article").innerText();
      expect(!shown.includes("仮の文書"), `${document.path} に「仮の文書」が残っている`);
      expect(shown.includes(document.firstSection), `${document.path} に「${document.firstSection}」が無い`);
    });
  }
  await step("register › 同意欄の「利用規約」「プライバシーポリシー」→ 別タブで差し替え後の本文", { screen: "register" });

  await consentBox.check();
  const registration = page.waitForResponse((response) => response.url().endsWith("/api/auth/sign-up/email") && response.request().method() === "POST");
  await page.getByRole("button", { name: "アカウントを作成", exact: true }).click();
  const registrationStatus = (await registration).status();
  expect(registrationStatus === 202, `登録APIは202を返すはず: ${registrationStatus}`);
  await page.getByRole("status").filter({ hasText: "登録を受け付けました" }).waitFor();
  await step("register › 同意して「アカウントを作成」→ 受付を表示", { screen: "register" });

  await page.goto("/legal/privacy");
  await page.getByRole("heading", { name: "プライバシーポリシー", exact: true }).waitFor();
  await step("legal › プライバシーポリシー（施行日と版、本文）", { screen: "legal" });

  await page.goto(await outbox("verification", user.email));
  const verification = page.waitForResponse((response) => response.url().endsWith("/api/auth/verify-email") && response.request().method() === "POST");
  await page.getByRole("button", { name: "メールアドレスを確認する", exact: true }).click();
  expect((await verification).status() === 200, "確認APIは200を返すはず");
  await page.getByRole("status").filter({ hasText: "確認が完了しました" }).waitFor();
  await step("verify-email › 確認完了", { screen: "verify-email" });

  expect((await login(user)) === 200, "確認後のログインは200のはず");
  await signedInHome();

  await page.goto("/settings");
  const consentCard = page.getByRole("region", { name: "利用規約とプライバシー" });
  await consentCard.getByText(/に同意$/u).first().waitFor();
  const agreedRows = await consentCard.getByText(/に同意$/u).count();
  expect(agreedRows === 2, `登録時の同意が2件表示されるはず: ${agreedRows}`);
  await step("settings › 登録時に記録した同意（文書・版・日時）を表示", { screen: "settings" });

  await consentCard.getByRole("button", { name: "同意を撤回" }).first().click();
  await consentCard.getByRole("button", { name: "撤回してログアウト" }).waitFor();
  await step("settings › ボタン「同意を撤回」→ 確認を表示", { screen: "settings" });
  const withdrawal = page.waitForResponse((response) => /\/api\/v1\/consents\/[^/]+\/withdraw$/u.test(response.url()));
  await consentCard.getByRole("button", { name: "撤回してログアウト" }).click();
  expect((await withdrawal).status() === 200, "撤回APIは200を返すはず");
  await page.getByRole("status").filter({ hasText: "同意を撤回したため、ログアウトしました。" }).waitFor();
  const cookies = (await context.cookies()).filter((cookie) => cookie.name.includes("session"));
  expect(cookies.length === 0, `撤回後に Session Cookie が残ってはいけない: ${cookies.map((cookie) => cookie.name).join(",")}`);
  await step("settings › ボタン「撤回してログアウト」→ ログアウト", { screen: "settings" });

  expect((await login(user)) === 200, "撤回後もアカウントは残り、ログインは200のはず");
  await page.getByRole("heading", { name: "利用規約とプライバシーポリシーへの同意", exact: true }).waitFor();
  const blocked = await page.request.get("/api/v1/features");
  expect(blocked.status() === 403, `再同意までは通常のAPIは403のはず: ${blocked.status()}`);
  await step("login › 再ログイン → 同意画面で止まる", { screen: "login" });

  await page.goto("/");
  await page.getByRole("heading", { name: "利用規約とプライバシーポリシーへの同意", exact: true }).waitFor();
  await page.getByRole("button", { name: "この端末からログアウト", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "ログアウトしました。" }).waitFor();
  expect((await context.cookies()).every((cookie) => !cookie.name.includes("session_token")), "同意画面からのログアウトで Session Cookie が消えるはず");
  await step("home › 同意画面の「この端末からログアウト」→「ログアウトしました。」", { screen: "home" });

  expect((await login(user)) === 200, "同意画面からログアウトした後も、ログインし直せるはず");
  await page.getByRole("heading", { name: "利用規約とプライバシーポリシーへの同意", exact: true }).waitFor();

  const agree = page.getByRole("button", { name: "同意して続ける", exact: true });
  expect(await agree.isDisabled(), "チェックするまで「同意して続ける」は押せないはず");
  await page.getByRole("checkbox", { name: CONSENT_LABEL }).check();
  await agree.click();
  await signedInHome();
  const reopened = await page.request.get("/api/v1/features");
  expect(reopened.status() === 200, `再同意のあとは通常のAPIが200のはず: ${reopened.status()}`);
  await step("login › ボタン「同意して続ける」→ home へ自動で移る", { screen: "home" });
}
