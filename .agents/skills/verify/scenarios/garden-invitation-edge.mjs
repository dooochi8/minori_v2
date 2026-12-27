import { randomUUID } from "node:crypto";

export const feature = "garden-admin";
export const screens = ["members", "invitation", "home"];

const WRONG_ACCOUNT = "招待リンクが無効か、招待先と異なるアカウントです。最新の招待メールと宛先を確認してください。";
const EXPIRED = "この招待の期限が切れています。";
const ALREADY_MEMBER = "この園にはすでに参加しています。";
const ALREADY_MEMBER_ON_CREATE = "このメールアドレスはすでに所属しています。";
const OWNER_ONLY = "の役割の変更と退会は、";

const ACCEPT_PATH = /\/invitations\/[^/]+\/accept$/u;

async function openMembers(page) {
  await page.goto("/members");
  await page.getByRole("heading", { name: "メンバーを招待", exact: true }).waitFor();
}

async function sendInvitation(page, email, role = "member") {
  await page.getByLabel("招待先メールアドレス", { exact: true }).fill(email);
  await page.getByRole("combobox", { name: "付与する役割", exact: true }).selectOption(role);
  const created = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/invitations") && response.request().method() === "POST");
  await page.getByRole("button", { name: "招待を送信", exact: true }).click();
  return (await created).status();
}

function historyRow(page, email) {
  return page.getByRole("region", { name: "招待履歴" }).getByRole("listitem").filter({ hasText: email });
}

async function acceptFrom(page, link) {
  await page.goto(link);
  await page.getByRole("button", { name: "招待を受け入れる", exact: true }).waitFor();
  const accepted = page.waitForResponse((response) => ACCEPT_PATH.test(new URL(response.url()).pathname));
  await page.getByRole("button", { name: "招待を受け入れる", exact: true }).click();
  return (await accepted).status();
}

export default async function gardenInvitationEdge({ page, run, step, login, signedInHome, logout, seed, addMember, outbox, expireInvitations, expect }) {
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
    await historyRow(page, user.email).getByText("配送済み", { exact: true }).waitFor();
  }
  await step("owner › 2人へ招待を送信 → 招待履歴に2件とも配送済み", { screen: "members" });

  await expireInvitations(late.email);
  await page.reload();
  await page.getByRole("heading", { name: "メンバーを招待", exact: true }).waitFor();
  await historyRow(page, late.email).filter({ hasText: "· 期限切れ ·" }).waitFor();
  await step("招待の送信から7日と1分が過ぎた状態にする → 招待履歴の表示が「期限切れ」", { screen: "members" });
  await logout();

  await signIn(stranger);
  const inviteeLink = await outbox("invitation", invitee.email);
  const wrongAccount = await acceptFrom(page, inviteeLink);
  expect(wrongAccount === 403, `別のメールの利用者の受け入れは 403 のはず: ${wrongAccount}`);
  await page.getByRole("alert").filter({ hasText: WRONG_ACCOUNT }).waitFor();
  expect(await page.getByRole("status").filter({ hasText: "招待を受け入れました" }).count() === 0, "別のメールの利用者に受け入れ完了が出た");
  await step("招待先と別のメールの利用者が招待リンクを開いて受け入れる → 403、案内「招待先と異なるアカウントです」", { screen: "invitation" });
  await expectNotJoined(stranger);
  await step("別のメールの利用者のホーム → 招待元の園は出ない", { screen: "home" });
  await logout();

  await signIn(late);
  const expired = await acceptFrom(page, await outbox("invitation", late.email));
  expect(expired === 409, `期限切れの招待の受け入れは 409 のはず: ${expired}`);
  await page.getByRole("alert").filter({ hasText: EXPIRED }).waitFor();
  await step("招待先本人が期限切れの招待リンクで受け入れる → 409、案内「この招待の期限が切れています。」", { screen: "invitation" });
  await expectNotJoined(late);
  await step("期限切れで受け入れられなかった招待先のホーム → 招待元の園は出ない", { screen: "home" });
  await logout();

  await signIn(invitee);
  const first = await acceptFrom(page, inviteeLink);
  expect(first >= 200 && first < 300, `招待先本人の受け入れは2xxのはず: ${first}`);
  await page.getByRole("status").filter({ hasText: "招待を受け入れました" }).waitFor();
  const again = await acceptFrom(page, inviteeLink);
  expect(again === 409, `受け入れ済みの招待の受け入れ直しは 409 のはず: ${again}`);
  await page.getByRole("alert").filter({ hasText: ALREADY_MEMBER }).waitFor();
  await step("受け入れた後に同じ招待リンクをもう一度受け入れる → 409、案内「この園にはすでに参加しています。」", { screen: "invitation" });
  await logout();

  await signIn(admin);
  await openMembers(page);
  const membersRegion = page.getByRole("region", { name: "メンバー" });
  const ownerRow = membersRegion.getByRole("listitem").filter({ hasText: owner.email });
  await ownerRow.filter({ hasText: OWNER_ONLY }).waitFor();
  expect(await membersRegion.getByRole("combobox", { name: `${owner.name}さんの役割`, exact: true }).isDisabled(), "admin は owner の役割を変えられないはず");
  expect(await ownerRow.getByRole("button", { name: "退会", exact: true }).isDisabled(), "admin は owner を退会させられないはず");
  const fresh = `invitee-${randomUUID()}@example.invalid`;
  expect(await sendInvitation(page, fresh) === 201, "admin の招待は201のはず");
  await historyRow(page, fresh).getByText("配送済み", { exact: true }).waitFor();
  await step("admin › members を開く → 招待を送信でき、owner の行は役割と「退会」が押せず、理由「園長（管理者）だけが行えます」", { screen: "members" });

  expect(await sendInvitation(page, invitee.email) === 409, "参加済みのメールアドレスへの招待は409のはず");
  await page.getByRole("alert").filter({ hasText: ALREADY_MEMBER_ON_CREATE }).waitFor();
  await step("admin › 参加済みのメールアドレスへ招待を送信 → 409、案内「このメールアドレスはすでに所属しています。」", { screen: "members" });
}
