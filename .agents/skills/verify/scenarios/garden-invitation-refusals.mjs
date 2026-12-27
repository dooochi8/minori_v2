import { randomUUID } from "node:crypto";

import { acceptInvitation, gardenStatusAfterLoad, invitationHistoryRow, openInvitation, openMembers, pressAccept, sendInvitation } from "./support/invitations.mjs";

export const feature = "garden-admin";
export const screens = ["members", "invitation", "home"];

const WRONG_ACCOUNT = "招待リンクが無効か、招待先と異なるアカウントです。最新の招待メールと宛先を確認してください。";
const EXPIRED = "この招待の期限が切れています。";
const ALREADY_MEMBER = "この園にはすでに参加しています。";
const ALREADY_MEMBER_ON_CREATE = "このメールアドレスはすでに所属しています。";

export default async function gardenInvitationRefusals({ page, run, step, login, signedInHome, logout, seed, addMember, outbox, expireInvitations, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const owner = await seed({ verified: true, garden: "検証つばき園", role: "owner", name: "検証 園長" });
  const admin = await seed({ verified: true, name: "検証 管理者" });
  await addMember(admin, owner.garden, "admin");
  const invitee = await seed({ verified: true, name: "検証 招待先" });
  const stranger = await seed({ verified: true, name: "検証 別の人" });
  const late = await seed({ verified: true, name: "検証 遅れた人" });

  const signIn = async (user) => {
    expect(await login(user) === 200, `${user.name} のログインに失敗した`);
    await signedInHome();
  };
  const expectNotJoined = async (user) => {
    await page.goto("/");
    await page.locator("#home-title").waitFor();
    expect(await page.getByText(owner.garden.name).count() === 0, `${user.name} のホームに招待元の園が出た`);
  };

  await signIn(owner);
  await openMembers(page);
  for (const user of [invitee, late]) {
    expect(await sendInvitation(page, user.email) === 201, `${user.email} への招待は201のはず`);
    await invitationHistoryRow(page, user.email).getByText("配送済み", { exact: true }).waitFor();
  }
  await step("owner › 2人へ招待を送信 → 招待履歴に2件とも配送済み", { screen: "members" });

  await expireInvitations(late, owner.garden);
  await page.reload();
  const lateRow = invitationHistoryRow(page, late.email);
  await lateRow.filter({ hasText: "期限切れ" }).waitFor();
  expect(await lateRow.filter({ hasText: "受け入れ待ち" }).count() === 0, "期限を過ぎた招待が「受け入れ待ち」のまま");
  await step("招待の送信から有効期間と1分が過ぎた状態にする → 招待履歴の表示が「期限切れ」", { screen: "members" });
  await logout();

  await signIn(stranger);
  const inviteeLink = await outbox("invitation", invitee.email);
  const wrongAccount = await acceptInvitation(page, inviteeLink);
  expect(wrongAccount === 403, `別のメールの利用者の受け入れは 403 のはず: ${wrongAccount}`);
  await page.getByRole("alert").filter({ hasText: WRONG_ACCOUNT }).waitFor();
  expect(await page.getByRole("status").filter({ hasText: "招待を受け入れました" }).count() === 0, "別のメールの利用者に受け入れ完了が出た");
  await step("招待先と別のメールの利用者が招待リンクを開いて受け入れる → 403、案内「招待先と異なるアカウントです」", { screen: "invitation" });
  await expectNotJoined(stranger);
  await step("別のメールの利用者のホーム → 招待元の園は出ない", { screen: "home" });
  await logout();

  await signIn(late);
  const expired = await acceptInvitation(page, await outbox("invitation", late.email));
  expect(expired === 409, `期限切れの招待の受け入れは 409 のはず: ${expired}`);
  await page.getByRole("alert").filter({ hasText: EXPIRED }).waitFor();
  await step("招待先本人が期限切れの招待リンクで受け入れる → 409、案内「この招待の期限が切れています。」", { screen: "invitation" });
  await expectNotJoined(late);
  await step("期限切れで受け入れられなかった招待先のホーム → 招待元の園は出ない", { screen: "home" });
  await logout();

  await signIn(invitee);
  await openInvitation(page, inviteeLink);
  const beforeOtherTab = await gardenStatusAfterLoad(page);
  expect(beforeOtherTab?.includes("所属する園がありません") === true, `受け入れ前は所属がない札が出るはず: ${beforeOtherTab}`);
  const otherTab = await page.context().newPage();
  try {
    const first = await acceptInvitation(otherTab, inviteeLink);
    expect(first >= 200 && first < 300, `招待先本人の受け入れは2xxのはず: ${first}`);
    await otherTab.getByRole("status").filter({ hasText: "招待を受け入れました" }).waitFor();
  } finally {
    await otherTab.close();
  }
  const again = await pressAccept(page);
  expect(again === 409, `受け入れ済みの招待の受け入れ直しは 409 のはず: ${again}`);
  await page.getByRole("alert").filter({ hasText: ALREADY_MEMBER }).waitFor();
  const notice = await gardenStatusAfterLoad(page);
  expect(notice === null, `参加済みの案内で園の札が残った: ${notice}`);
  await step("別のタブで受け入れた招待を、受け入れ前に開いていた画面で受け入れ直す → 409、案内「この園にはすでに参加しています。」、所属がない札が消える", { screen: "invitation" });
  await logout();

  await signIn(admin);
  await openMembers(page);
  const fresh = `invitee-${randomUUID()}@example.invalid`;
  expect(await sendInvitation(page, fresh) === 201, "admin の招待は201のはず");
  await invitationHistoryRow(page, fresh).getByText("配送済み", { exact: true }).waitFor();
  const inviteeRows = await invitationHistoryRow(page, invitee.email).count();
  expect(await sendInvitation(page, invitee.email) === 409, "参加済みのメールアドレスへの招待は409のはず");
  await page.getByRole("alert").filter({ hasText: ALREADY_MEMBER_ON_CREATE }).waitFor();
  expect(await invitationHistoryRow(page, invitee.email).count() === inviteeRows, "参加済みの宛先への招待が招待履歴に増えた");
  await step("admin › 新しい宛先へは招待を送れ、参加済みのメールアドレスへの招待は 409、案内「このメールアドレスはすでに所属しています。」", { screen: "members" });
}
