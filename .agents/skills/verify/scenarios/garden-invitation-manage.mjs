import { randomUUID } from "node:crypto";

export const feature = "garden-admin";
export const screens = ["members", "login", "invitation"];

const RESEND_INTERVAL_MS = 61_000;

export default async function gardenInvitationManage({ page, run, step, login, logout, registerVerified, outbox, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const owner = run.seeded.findLast((record) => record.verified && record.garden?.role === "owner");
  expect(owner, "seed-user --verified --garden <園名> --role owner で作った owner が必要");
  const invitee = { email: `invitee-${randomUUID()}@example.invalid`, password: "verify-only-password-123" };
  const revokedEmail = `revoked-${randomUUID()}@example.invalid`;

  const history = page.getByRole("region", { name: "招待履歴" });
  const row = (email) => history.getByRole("listitem").filter({ hasText: email });
  const invite = async (email) => {
    await page.getByLabel("招待先メールアドレス", { exact: true }).fill(email);
    await page.getByRole("combobox", { name: "付与する役割", exact: true }).selectOption("member");
    const created = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/invitations") && response.request().method() === "POST");
    await page.getByRole("button", { name: "招待を送信", exact: true }).click();
    const status = (await created).status();
    expect(status === 201, `招待APIは201を返すはず: ${status}`);
    await row(email).getByText("配送済み", { exact: true }).waitFor();
    await page.getByRole("status").filter({ hasText: `${email} に招待を送信しました。` }).waitFor();
  };

  expect(await login(owner) === 200, "owner のログインに失敗した");
  await page.getByText("ログイン中", { exact: true }).waitFor();
  await page.goto("/members");
  await page.getByRole("heading", { name: "メンバーを招待", exact: true }).waitFor();

  await invite(invitee.email);
  const firstLink = await outbox("invitation", invitee.email);
  await step("members › ボタン「招待を送信」→ 宛先つきの送信完了", { screen: "members" });

  await page.getByLabel("招待先メールアドレス", { exact: true }).fill(invitee.email);
  const duplicate = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/invitations") && response.request().method() === "POST");
  await page.getByRole("button", { name: "招待を送信", exact: true }).click();
  const duplicateStatus = (await duplicate).status();
  expect(duplicateStatus === 409, `招待中の宛先への再招待は409のはず: ${duplicateStatus}`);
  await page.getByRole("alert").filter({ hasText: `${invitee.email} にはすでに招待中です。招待履歴の「再送」から送り直してください。` }).waitFor();
  expect(await history.getByRole("listitem").filter({ hasText: invitee.email }).count() === 1, "再招待で招待履歴の行を増やしてはいけない");
  expect(await outbox("invitation", invitee.email) === firstLink, "再招待で新しい招待リンクを送ってはいけない");
  await step("members › 招待中の宛先へボタン「招待を送信」→ すでに招待中の案内", { screen: "members" });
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
  await row(revokedEmail).getByText(/ · 取消済み · /u).waitFor();
  await row(revokedEmail).getByRole("status").filter({ hasText: `${revokedEmail} への招待を取り消しました。` }).waitFor();
  expect(await row(revokedEmail).getByRole("button", { name: "再送", exact: true }).isDisabled(), "取り消した招待は再送できないはず");
  await step("members › ボタン「取消」（中止のあと確定）→ 取消済み", { screen: "members" });

  await page.waitForTimeout(Math.max(0, RESEND_INTERVAL_MS - (Date.now() - sentAt)));
  const resent = page.waitForResponse((response) => /\/invitations\/[^/]+\/resend$/u.test(new URL(response.url()).pathname));
  await row(invitee.email).getByRole("button", { name: "再送", exact: true }).click();
  const resendStatus = (await resent).status();
  expect(resendStatus === 202, `再送APIは202を返すはず: ${resendStatus}`);
  await row(invitee.email).getByRole("status").filter({ hasText: `${invitee.email} に招待を再送しました。` }).waitFor();
  const secondLink = await outbox("invitation", invitee.email);
  expect(secondLink !== firstLink, "再送で新しい招待リンクが届くはず");
  await step("members › ボタン「再送」（間隔のあと）→ 新しい招待リンク", { screen: "members" });

  await logout();
  await registerVerified({ name: "招待された職員", ...invitee });

  await page.goto(firstLink);
  await page.getByRole("button", { name: "招待を受け入れる", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "招待リンクが無効か、招待先と異なるアカウントです。" }).waitFor();
  await step("invitation › 再送前の古いリンクで「招待を受け入れる」→ 拒否", { screen: "invitation" });

  await page.goto(secondLink);
  await page.getByRole("button", { name: "招待を受け入れる", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "招待を受け入れました" }).waitFor();
  await step("invitation › 再送後の新しいリンクで「招待を受け入れる」→ 受け入れ完了", { screen: "invitation" });

  await page.goto("/members");
  await page.getByRole("alert").filter({ hasText: "園の管理画面は園長（管理者）と副管理者のみ利用できます。" }).waitFor();
  await step("members › member で開く → 管理画面を見せない", { screen: "members" });
}
