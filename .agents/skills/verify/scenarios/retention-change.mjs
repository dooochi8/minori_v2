export const feature = "settings-usage";
export const screens = ["settings"];

const GARDEN = "検証さくら園";

async function signIn(page, context, login, signedInHome, user, expect) {
  await context.clearCookies();
  expect(await login(user) === 200, `${user.name} のログインに失敗した`);
  await signedInHome();
  await page.goto("/settings");
  await page.getByRole("heading", { name: "設定", exact: true, level: 1 }).waitFor();
}

async function patchAsCurrentUser(page, organizationId) {
  return page.evaluate(async (id) => {
    const response = await fetch(`/api/v1/organizations/${encodeURIComponent(id)}/retention-policy`, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
      body: JSON.stringify({ data_type: "conversation", days: 30 }),
    });
    return { status: response.status, code: (await response.json()).code };
  }, organizationId);
}

export default async function retentionChange({ page, context, run, step, login, signedInHome, seed, addMember, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const owner = await seed({ verified: true, garden: GARDEN, role: "owner", name: "検証 園長" });
  const member = await seed({ verified: true, name: "検証 保育士" });
  await addMember(member, owner.garden, "member");

  await signIn(page, context, login, signedInHome, owner, expect);
  const card = page.getByRole("region", { name: "会話の保持期間" });
  await card.getByText("365日", { exact: true }).waitFor();
  await step("settings › 見出し「会話の保持期間」（owner、現在365日）", { screen: "settings" });

  await card.getByLabel("新しい保持期間").selectOption("30");
  await card.getByRole("button", { name: "影響を確認する", exact: true }).click();
  await card.getByText(/30日に変更すると、.+に発効します。/u).waitFor();
  await step("settings › ボタン「影響を確認する」（30日の影響と発効日）", { screen: "settings" });

  const scheduled = page.waitForResponse((candidate) => new URL(candidate.url()).pathname.endsWith("/retention-policy") && candidate.request().method() === "PATCH");
  await card.getByRole("button", { name: "この内容で変更を予約", exact: true }).click();
  const scheduledStatus = (await scheduled).status();
  expect(scheduledStatus === 200, `変更の予約は200のはず: ${scheduledStatus}`);
  await card.getByText("30日への変更を予約中です。", { exact: true }).waitFor();
  expect(await card.getByText("365日", { exact: true }).count() === 1, "発効前は現在の保持期間が365日のまま");
  await step("settings › ボタン「この内容で変更を予約」（予約中の表示）", { screen: "settings" });

  await signIn(page, context, login, signedInHome, member, expect);
  expect(await page.getByRole("region", { name: "会話の保持期間" }).count() === 0, "member の設定に保持期間の変更欄を出さない");
  const denied = await patchAsCurrentUser(page, owner.garden.organizationId);
  expect(denied.status === 403 && denied.code === "RETENTION_OWNER_REQUIRED", `member のAPI変更は403のはず: ${JSON.stringify(denied)}`);
  await step("settings › member には変更欄がなく、APIでも403", { screen: "settings" });

  await signIn(page, context, login, signedInHome, owner, expect);
  const ownerCard = page.getByRole("region", { name: "会話の保持期間" });
  await ownerCard.getByText("30日への変更を予約中です。", { exact: true }).waitFor();
  const cancelled = page.waitForResponse((candidate) => new URL(candidate.url()).pathname.endsWith("/retention-policy/pending") && candidate.request().method() === "DELETE");
  await ownerCard.getByRole("button", { name: "予約を取り消す", exact: true }).click();
  const cancelledStatus = (await cancelled).status();
  expect(cancelledStatus === 200, `予約の取消は200のはず: ${cancelledStatus}`);
  await ownerCard.getByText("予約していた変更を取り消しました。保持期間は変わりません。", { exact: true }).waitFor();
  expect(await ownerCard.getByText("30日への変更を予約中です。", { exact: true }).count() === 0, "取消後は予約中の表示を消す");
  await step("settings › ボタン「予約を取り消す」（取消後は365日のまま）", { screen: "settings" });
}
