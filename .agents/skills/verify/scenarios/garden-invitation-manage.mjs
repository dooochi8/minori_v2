import { randomUUID } from "node:crypto";

export const feature = "garden-admin";
export const screens = ["members", "login", "invitation"];

const RESEND_INTERVAL_MS = 61_000;

export default async function gardenInvitationManage({ page, run, step, login, outbox, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const owner = run.seeded.findLast((record) => record.verified && record.garden?.role === "owner");
  expect(owner, "seed-user --verified --garden <園名> --role owner で作った owner が必要");
  const invitee = { email: `invitee-${randomUUID()}@example.invalid`, password: "verify-only-password-123" };
  const revokedEmail = `revoked-${randomUUID()}@example.invalid`;

  const history = page.getByRole("region", { name: "招待履歴" });
  const row = (email) => history.getByRole("listitem").filter({ hasText: email });
  const invite = async (email) => {
    await page.getByLabel("招待先メールアドレス", { exact: true }).fill(email);
    await page.getByRole("combobox", { name: "付与するRole", exact: true }).selectOption("member");
    const created = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/invitations") && response.request().method() === "POST");
    await page.getByRole("button", { name: "招待を送信", exact: true }).click();
    const status = (await created).status();
    expect(status === 201, `招待APIは201を返すはず: ${status}`);
    await row(email).getByText("配送済み", { exact: true }).waitFor();
  };

  expect(await login(owner) === 200, "owner のログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();
  await page.goto("/members");
  await page.getByRole("heading", { name: "メンバーを招待", exact: true }).waitFor();

  await invite(invitee.email);
  const firstLink = await outbox("invitation", invitee.email);
  const sentAt = Date.now();
  await row(invitee.email).getByRole("button", { name: "再送", exact: true }).click();
  await row(invitee.email).getByRole("alert").filter({ hasText: "再送間隔が短すぎます。しばらく待ってください。" }).waitFor();
  expect(await outbox("invitation", invitee.email) === firstLink, "間隔内の再送で新しい招待リンクを送ってはいけない");
  await step("members › ボタン「再送」（送信直後）→ 再送間隔の拒否", { screen: "members" });

  await invite(revokedEmail);
  page.once("dialog", (dialog) => { void dialog.dismiss(); });
  await row(revokedEmail).getByRole("button", { name: "取消", exact: true }).click();
  expect(await row(revokedEmail).getByRole("button", { name: "取消", exact: true }).isEnabled(), "確認ダイアログを中止したら招待は取り消されないはず");
  const revoked = page.waitForResponse((response) => response.request().method() === "DELETE" && /\/invitations\/[^/]+$/u.test(new URL(response.url()).pathname));
  page.once("dialog", (dialog) => { void dialog.accept(); });
  await row(revokedEmail).getByRole("button", { name: "取消", exact: true }).click();
  const revokeStatus = (await revoked).status();
  expect(revokeStatus === 200, `取消APIは200を返すはず: ${revokeStatus}`);
  await row(revokedEmail).getByText(/ · revoked · /u).waitFor();
  await row(revokedEmail).getByRole("status").filter({ hasText: "操作を反映しました。" }).waitFor();
  expect(await row(revokedEmail).getByRole("button", { name: "再送", exact: true }).isDisabled(), "取り消した招待は再送できないはず");
  await step("members › ボタン「取消」（中止のあと確定）→ 取消済み", { screen: "members" });

  await page.waitForTimeout(Math.max(0, RESEND_INTERVAL_MS - (Date.now() - sentAt)));
  const resent = page.waitForResponse((response) => /\/invitations\/[^/]+\/resend$/u.test(new URL(response.url()).pathname));
  await row(invitee.email).getByRole("button", { name: "再送", exact: true }).click();
  const resendStatus = (await resent).status();
  expect(resendStatus === 202, `再送APIは202を返すはず: ${resendStatus}`);
  await row(invitee.email).getByRole("status").filter({ hasText: "操作を反映しました。" }).waitFor();
  const secondLink = await outbox("invitation", invitee.email);
  expect(secondLink !== firstLink, "再送で新しい招待リンクが届くはず");
  await step("members › ボタン「再送」（間隔のあと）→ 新しい招待リンク", { screen: "members" });

  await page.goto("/login");
  await page.getByRole("button", { name: "この端末からログアウト", exact: true }).click();
  await page.getByRole("button", { name: "ログイン", exact: true }).waitFor();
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

  await page.goto(firstLink);
  await page.getByRole("button", { name: "招待を受け入れる", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "招待リンクが無効か、招待先と異なるアカウントです。" }).waitFor();
  await step("invitation › 再送前の古いリンクで「招待を受け入れる」→ 拒否", { screen: "invitation" });

  await page.goto(secondLink);
  await page.getByRole("button", { name: "招待を受け入れる", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "招待を受け入れました" }).waitFor();
  await step("invitation › 再送後の新しいリンクで「招待を受け入れる」→ 受け入れ完了", { screen: "invitation" });

  await page.goto("/members");
  await page.getByRole("alert").filter({ hasText: "園の管理画面はownerまたはadminのみ利用できます。" }).waitFor();
  await step("members › member で開く → 管理画面を見せない", { screen: "members" });
}
