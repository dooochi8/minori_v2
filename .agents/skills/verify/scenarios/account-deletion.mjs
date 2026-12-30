export const feature = "settings-usage";
export const screens = ["settings", "login", "home"];

const GARDEN = "検証あやめ園";

async function openDeletionCard(page) {
  await page.goto("/settings");
  const card = page.getByRole("region", { name: "アカウントの削除" });
  await card.waitFor();
  await card.getByRole("button", { name: "アカウントを削除する", exact: true }).click();
  await card.getByRole("checkbox", { name: /日後に、園へ共有したものを含めて完全に消えることを理解しました$/u }).check();
  await card.getByRole("button", { name: "削除を依頼してログアウト", exact: true }).and(page.locator(":enabled")).waitFor();
  return card;
}

async function apiStatus(page, path) {
  return page.evaluate(async (target) => (await fetch(target, { credentials: "same-origin" })).status, path);
}

export default async function accountDeletion({ page, context, step, login, signedInHome, seed, addMember, expect }) {
  const owner = await seed({ verified: true, garden: GARDEN, role: "owner", name: "検証 園長" });
  const member = await seed({ verified: true, name: "検証 退会者" });
  await addMember(member, owner.garden, "member");

  expect(await login(owner) === 200, "園長のログインに失敗した");
  await signedInHome();
  const ownerCard = await openDeletionCard(page);
  await step("settings › 「アカウントを削除する」で注意と確認のチェックを出す", { screen: "settings" });
  await ownerCard.getByRole("button", { name: "削除を依頼してログアウト", exact: true }).click();
  await ownerCard.getByRole("alert").filter({ hasText: "がいない園があるため削除できません。" }).waitFor();
  expect(await apiStatus(page, "/api/v1/features") === 200, "ただ一人の園長は削除を断られ、ログインしたままのはず");
  await step("settings › ただ一人の園長は「ほかに園長（管理者）がいない園があるため削除できません。」", { screen: "settings" });

  await context.clearCookies();
  expect(await login(member) === 200, "退会者のログインに失敗した");
  await signedInHome();
  const memberCard = await openDeletionCard(page);
  await memberCard.getByRole("button", { name: "削除を依頼してログアウト", exact: true }).click();
  await page.getByText("アカウントの削除を受け付け、ログアウトしました。", { exact: false }).waitFor();
  expect((await context.cookies()).every((cookie) => !cookie.name.includes("session_token")), "削除の依頼でセッションの cookie が消えるはず");
  expect(await apiStatus(page, "/api/v1/features") === 401, "削除の依頼後は API を使えないはず");
  await step("settings › 「削除を依頼してログアウト」で全端末からログアウトし、取り消せる期限を出す", { screen: "settings" });

  expect(await login(member) === 200, "削除の手続き中でもパスワードでログインし直せるはず");
  await page.getByRole("heading", { name: "アカウントの削除の手続き中です", exact: true }).waitFor();
  await page.getByText("に、このアカウントと、園へ共有したものを含むデータを完全に削除します。", { exact: false }).waitFor();
  expect(await apiStatus(page, "/api/v1/features") === 401, "取消用のログインでは通常の API を使えないはず");
  await step("login › ログインし直すと、削除の予定と「削除を取り消す」だけを出す", { screen: "login" });

  await page.goto("/settings");
  await page.getByRole("button", { name: "削除を取り消す", exact: true }).waitFor();
  await page.getByRole("button", { name: "この端末からログアウト", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "ログアウトしました。" }).waitFor();
  expect((await context.cookies()).every((cookie) => !cookie.name.includes("session_token")), "削除の手続き中の画面からのログアウトでセッションの cookie が消えるはず");
  await step("settings › 削除の手続き中の画面の「この端末からログアウト」→「ログアウトしました。」", { screen: "settings" });

  expect(await login(member) === 200, "手続き中の画面からログアウトした後も、ログインし直せるはず");
  await page.getByRole("heading", { name: "アカウントの削除の手続き中です", exact: true }).waitFor();
  await page.getByRole("button", { name: "削除を取り消す", exact: true }).click();
  await signedInHome();
  expect(await apiStatus(page, "/api/v1/features") === 200, "取り消すとこれまでどおり使えるはず");
  await step("home › 「削除を取り消す」でホームへ戻り、これまでどおり使える", { screen: "home" });
}
