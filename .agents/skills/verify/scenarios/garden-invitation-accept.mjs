import { randomUUID } from "node:crypto";

export const feature = "garden-admin";
export const screens = ["members", "login", "invitation", "home"];

export default async function gardenInvitationAccept({ page, run, step, login, outbox, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const owner = run.seeded.findLast((record) => record.verified && record.garden?.role === "owner");
  expect(owner, "seed-user --verified --garden <園名> --role owner で作った owner が必要");
  const invitee = { email: `invitee-${randomUUID()}@example.invalid`, password: "verify-only-password-123" };

  expect(await login(owner) === 200, "owner のログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();
  await page.goto("/members");
  await page.getByRole("heading", { name: "メンバーを招待", exact: true }).waitFor();
  await step("owner で members を開く", { screen: "members" });

  await page.getByLabel("招待先メールアドレス", { exact: true }).fill(invitee.email);
  await page.getByRole("combobox", { name: "付与するRole", exact: true }).selectOption("member");
  const invitation = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/invitations") && response.request().method() === "POST");
  await page.getByRole("button", { name: "招待を送信", exact: true }).click();
  const invitationStatus = (await invitation).status();
  expect(invitationStatus === 201, `招待APIは201を返すはず: ${invitationStatus}`);
  const sent = page.getByRole("region", { name: "招待履歴" }).getByRole("listitem").filter({ hasText: invitee.email });
  await sent.getByText("配送済み", { exact: true }).waitFor();
  await step("members › ボタン「招待を送信」→ 招待履歴に配送済み", { screen: "members" });

  await page.goto("/login");
  await page.getByRole("button", { name: "この端末からログアウト", exact: true }).click();
  await page.getByRole("button", { name: "ログイン", exact: true }).waitFor();
  await step("login › ボタン「この端末からログアウト」→ owner を終える", { screen: "login" });

  await page.goto("/register");
  await page.getByLabel("お名前", { exact: true }).fill("招待された職員");
  await page.getByLabel("メールアドレス", { exact: true }).fill(invitee.email);
  await page.getByLabel("パスワード", { exact: true }).fill(invitee.password);
  await page.getByRole("checkbox", { name: "利用規約とプライバシーポリシーに同意します" }).check();
  await page.getByRole("button", { name: "確認待ちアカウントを作成", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "登録を受け付けました" }).waitFor();
  await page.goto(await outbox("verification", invitee.email));
  await page.getByRole("button", { name: "メールアドレスを確認する", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "確認が完了しました" }).waitFor();
  expect(await login(invitee) === 200, "招待先のログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();
  await step("招待先で登録・メール確認・ログイン", { screen: "login" });

  const link = await outbox("invitation", invitee.email);
  expect(/^\/invitation\/[^/#]+#token=/u.test(link), `招待リンクの形が違う: ${link.replace(/token=.*/u, "token=…")}`);
  await page.goto(link);
  await page.getByRole("button", { name: "招待を受け入れる", exact: true }).waitFor();
  expect(new URL(page.url()).hash === "", "招待Tokenが URL に残ってはいけない");
  await step("受信箱の招待リンクを開く", { screen: "invitation" });

  const acceptance = page.waitForResponse((response) => /\/invitations\/[^/]+\/accept$/u.test(new URL(response.url()).pathname));
  await page.getByRole("button", { name: "招待を受け入れる", exact: true }).click();
  const acceptanceStatus = (await acceptance).status();
  expect(acceptanceStatus >= 200 && acceptanceStatus < 300, `受け入れAPIは2xxのはず: ${acceptanceStatus}`);
  await page.getByRole("status").filter({ hasText: "招待を受け入れました" }).waitFor();
  await step("invitation › ボタン「招待を受け入れる」→ 受け入れ完了", { screen: "invitation" });

  await page.getByRole("link", { name: "ホームを開く", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await page.getByText(owner.garden.name).first().waitFor();
  await step("リンク「ホームを開く」→ 招待元の園を表示", { screen: "home" });
}
