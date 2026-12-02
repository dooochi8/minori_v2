import { randomUUID } from "node:crypto";

export const feature = "garden-admin";
export const screens = ["members", "login", "invitation"];

const GARDEN = "検証あおば園";
const LAST_OWNER_REASON = "最後のownerのため、降格・退会できません。先に別のメンバーをownerにしてください。";
const OWNER_ONLY_REASON = "ownerのRoleの変更と退会は、ownerだけが行えます。";

export default async function gardenOwnerTransfer({ page, run, step, login, seed, outbox, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const owner = await seed({ verified: true, garden: GARDEN, role: "owner", name: "元のowner" });
  const successor = { name: "移譲先の職員", email: `successor-${randomUUID()}@example.invalid`, password: "verify-only-password-123" };

  const membersRegion = page.getByRole("region", { name: "メンバー" });
  const memberRow = (email) => membersRegion.getByRole("listitem").filter({ hasText: email });
  const roleSelect = (name) => membersRegion.getByRole("combobox", { name: `${name}さんのRole`, exact: true });
  const optionValues = async (name) => roleSelect(name).locator("option").evaluateAll((options) => options.map((option) => option.value));
  const roleResponse = () => page.waitForResponse((response) => response.request().method() === "PATCH" && new URL(response.url()).pathname.endsWith("/role"));
  const logout = async () => {
    await page.goto("/login");
    await page.getByRole("button", { name: "この端末からログアウト", exact: true }).click();
    await page.getByRole("button", { name: "ログイン", exact: true }).waitFor();
  };
  const openMembers = async () => {
    await page.goto("/members");
    await page.getByRole("heading", { name: "メンバー", exact: true }).waitFor();
  };

  expect(await login(owner) === 200, "owner のログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();
  await openMembers();
  await memberRow(owner.email).getByText(LAST_OWNER_REASON, { exact: true }).waitFor();
  expect(await roleSelect(owner.name).isDisabled(), "最後の owner の Role は選べないはず");
  expect(await memberRow(owner.email).getByRole("button", { name: "退会", exact: true }).isDisabled(), "最後の owner は退会できないはず");
  await step("members › 最後の owner の行 → Role と「退会」を理由つきで止める", { screen: "members" });

  const lastOwnerDemotion = await page.evaluate(async ({ organizationId }) => {
    const base = `/api/v1/organizations/${encodeURIComponent(organizationId)}`;
    const list = await (await fetch(`${base}/management/members`, { credentials: "same-origin" })).json();
    const self = list.members.find((member) => member.userId === list.userId);
    const operationId = crypto.randomUUID();
    const response = await fetch(`${base}/members/${encodeURIComponent(self.membershipId)}/role`, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "content-type": "application/json", "Idempotency-Key": operationId },
      body: JSON.stringify({ role: "admin", operationId }),
    });
    return response.status;
  }, { organizationId: owner.garden.organizationId });
  expect(lastOwnerDemotion === 403, `最後の owner の降格はAPIでも403のはず: ${lastOwnerDemotion}`);

  await page.getByLabel("招待先メールアドレス", { exact: true }).fill(successor.email);
  await page.getByRole("combobox", { name: "付与するRole", exact: true }).selectOption("member");
  const created = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/invitations") && response.request().method() === "POST");
  await page.getByRole("button", { name: "招待を送信", exact: true }).click();
  expect((await created).status() === 201, "招待APIは201を返すはず");
  await logout();

  await page.goto("/register");
  await page.getByLabel("お名前", { exact: true }).fill(successor.name);
  await page.getByLabel("メールアドレス", { exact: true }).fill(successor.email);
  await page.getByLabel("パスワード", { exact: true }).fill(successor.password);
  await page.getByRole("button", { name: "確認待ちアカウントを作成", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "登録を受け付けました" }).waitFor();
  await page.goto(await outbox("verification", successor.email));
  await page.getByRole("button", { name: "メールアドレスを確認する", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "確認が完了しました" }).waitFor();
  expect(await login(successor) === 200, "移譲先のログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();
  await page.goto(await outbox("invitation", successor.email));
  await page.getByRole("button", { name: "招待を受け入れる", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "招待を受け入れました" }).waitFor();
  await logout();

  expect(await login(owner) === 200, "owner の再ログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();
  await openMembers();
  await memberRow(successor.email).waitFor();
  expect(JSON.stringify(await optionValues(successor.name)) === JSON.stringify(["owner", "admin", "member"]), "owner には owner への昇格の選択肢があるはず");

  let promotionDialog = "";
  page.once("dialog", (dialog) => { promotionDialog = dialog.message(); void dialog.dismiss(); });
  await roleSelect(successor.name).selectOption("owner");
  expect(promotionDialog.includes("園の削除・保持期間の変更ができます"), `昇格の確認でownerの権限を示すはず: ${promotionDialog}`);
  expect(await roleSelect(successor.name).inputValue() === "member", "確認を中止したら Role は変わらないはず");
  await step("members › 「移譲先の職員さんのRole」で owner（確認を中止）→ member のまま", { screen: "members" });

  const promoted = roleResponse();
  page.once("dialog", (dialog) => { void dialog.accept(); });
  await roleSelect(successor.name).selectOption("owner");
  expect((await promoted).status() === 200, "owner への昇格は200のはず");
  await memberRow(successor.email).getByRole("status").filter({ hasText: "操作を反映しました。" }).waitFor();
  await roleSelect(owner.name).and(page.locator("select:enabled")).waitFor();
  expect(await roleSelect(successor.name).inputValue() === "owner", "移譲先の Role は owner になるはず");
  await step("members › 「移譲先の職員さんのRole」で owner（確定）→ owner が2人", { screen: "members" });

  let demotionDialog = "";
  const demoted = roleResponse();
  page.once("dialog", (dialog) => { demotionDialog = dialog.message(); void dialog.accept(); });
  await roleSelect(owner.name).selectOption("admin");
  expect(demotionDialog.includes("自分をadminに降格しますか"), `自分の降格は確認するはず: ${demotionDialog}`);
  expect((await demoted).status() === 200, "自分の降格は200のはず");
  await memberRow(successor.email).getByText(OWNER_ONLY_REASON, { exact: true }).waitFor();
  expect(await roleSelect(owner.name).inputValue() === "admin", "自分の Role は admin になるはず");
  expect(JSON.stringify(await optionValues(owner.name)) === JSON.stringify(["admin", "member"]), "admin には owner への昇格の選択肢を出さないはず");
  expect(await roleSelect(successor.name).isDisabled(), "admin は owner の Role を変えられないはず");
  expect(await memberRow(successor.email).getByRole("button", { name: "退会", exact: true }).isDisabled(), "admin は owner を退会させられないはず");
  await page.getByRole("region", { name: "所属する園" }).getByText("admin", { exact: true }).waitFor();
  await step("members › 自分の Role で admin（確定）→ admin の権限で再表示", { screen: "members" });

  await logout();
  expect(await login(successor) === 200, "新しい owner のログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();
  await openMembers();
  await memberRow(successor.email).getByText(LAST_OWNER_REASON, { exact: true }).waitFor();
  expect(await roleSelect(successor.name).isDisabled(), "移譲後の最後の owner は降格できないはず");
  await step("members › 移譲先が最後の owner → 降格と「退会」を理由つきで止める", { screen: "members" });
}
