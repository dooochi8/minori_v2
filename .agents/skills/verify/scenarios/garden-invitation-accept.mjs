import { randomUUID } from "node:crypto";

import { gardenStatusAfterLoad, invitationHistoryRow, joinedMessage, openMembers, sendInvitation } from "./support/invitations.mjs";

export const feature = "garden-admin";
export const screens = ["members", "login", "invitation", "home"];

export default async function gardenInvitationAccept({ page, run, step, login, signedInHome, logout, registerVerified, outbox, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const owner = run.seeded.findLast((record) => record.verified && record.garden?.role === "owner");
  expect(owner, "seed-user --verified --garden <園名> --role owner で作った owner が必要");
  const invitee = { email: `invitee-${randomUUID()}@example.invalid`, password: "verify-only-password-123" };

  expect(await login(owner) === 200, "owner のログインに失敗した");
  await signedInHome();
  await openMembers(page);
  await step("owner で members を開く", { screen: "members" });

  const invitationStatus = await sendInvitation(page, invitee.email);
  expect(invitationStatus === 201, `招待APIは201を返すはず: ${invitationStatus}`);
  await invitationHistoryRow(page, invitee.email).getByText("配送済み", { exact: true }).waitFor();
  await step("members › ボタン「招待を送信」→ 招待履歴に配送済み", { screen: "members" });

  await logout();
  await step("login › ボタン「この端末からログアウト」→ owner を終える", { screen: "login" });

  await registerVerified({ name: "招待された職員", ...invitee });
  await step("招待先で登録・メール確認・ログイン", { screen: "login" });

  const link = await outbox("invitation", invitee.email);
  expect(/^\/invitation\/[^/#]+#token=/u.test(link), `招待リンクの形が違う: ${link.replace(/token=.*/u, "token=…")}`);
  await page.goto(link);
  await page.getByRole("button", { name: "招待を受け入れる", exact: true }).waitFor();
  expect(new URL(page.url()).hash === "", "招待Tokenが URL に残ってはいけない");
  const before = await gardenStatusAfterLoad(page);
  expect(before?.includes("所属する園がありません") === true, `受け入れ前は所属がない札が出るはず: ${before}`);
  await step("受信箱の招待リンクを開く → 受け入れ前なので「所属する園がありません」", { screen: "invitation" });

  const acceptance = page.waitForResponse((response) => /\/invitations\/[^/]+\/accept$/u.test(new URL(response.url()).pathname));
  await page.getByRole("button", { name: "招待を受け入れる", exact: true }).click();
  const acceptanceStatus = (await acceptance).status();
  expect(acceptanceStatus >= 200 && acceptanceStatus < 300, `受け入れAPIは2xxのはず: ${acceptanceStatus}`);
  await joinedMessage(page, owner.garden.name).waitFor();
  const after = await gardenStatusAfterLoad(page);
  expect(after === null, `受け入れた直後に園の札が残った: ${after}`);
  await step("invitation › ボタン「招待を受け入れる」→ 「招待元の園」に参加しました、園の札が消える", { screen: "invitation" });

  await page.getByRole("link", { name: "ホームを開く", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await page.getByText(owner.garden.name).first().waitFor();
  await step("リンク「ホームを開く」→ 招待元の園を表示", { screen: "home" });
}
