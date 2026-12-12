export const feature = "home-shell";
export const screens = ["home", "settings"];

const GARDEN = "検証あおい園";
const STAFF_LINKS = ["ホーム", "AI結果", "園の共有", "設定"];

async function signIn(page, context, login, user, expect) {
  await context.clearCookies();
  expect(await login(user) === 200, `${user.name} のログインに失敗した`);
  await page.goto("/");
  await page.locator(".garden-status--ready").waitFor({ state: "attached" });
}

function visibleNavigation(page) {
  return page.getByRole("navigation").filter({ visible: true });
}

async function openSettings(page) {
  await visibleNavigation(page).getByRole("link", { name: "設定", exact: true }).click();
  await page.getByRole("heading", { name: "設定", exact: true, level: 1 }).waitFor();
  await page.locator(".garden-status--ready").waitFor({ state: "attached" });
}

export default async function staffNavigation({ page, context, step, login, seed, addMember, expect }) {
  const owner = await seed({ verified: true, garden: GARDEN, role: "owner", name: "検証 園長" });
  const staff = await seed({ verified: true, name: "検証 保育士" });
  addMember(staff, owner.garden, "member");
  const admin = await seed({ verified: true, name: "検証 主任" });
  addMember(admin, owner.garden, "admin");

  await signIn(page, context, login, staff, expect);
  const navigation = visibleNavigation(page);
  expect(await navigation.getByRole("link", { name: "園の管理", exact: true }).count() === 0, "職員のナビに「園の管理」を出さない");
  for (const name of STAFF_LINKS) {
    expect(await navigation.getByRole("link", { name, exact: true }).count() === 1, `職員のナビにも「${name}」を出す`);
  }
  await step("home › 職員のナビに「園の管理」がない", { screen: "home" });

  await openSettings(page);
  expect(await page.getByRole("link", { name: "利用状況を確認する" }).count() === 0, "職員の設定に「利用状況を確認する」を出さない");
  expect(await page.getByRole("heading", { name: "会話の保持期間" }).count() === 0, "職員の設定に保持期間の変更欄を出さない");
  expect(await visibleNavigation(page).getByRole("link", { name: "園の管理", exact: true }).count() === 0, "設定でも職員のナビに「園の管理」を出さない");
  await step("settings › 職員には利用状況と保持期間の欄がない", { screen: "settings", fullPage: true });

  await signIn(page, context, login, admin, expect);
  await visibleNavigation(page).getByRole("link", { name: "園の管理", exact: true }).waitFor();
  await openSettings(page);
  await page.getByRole("link", { name: "利用状況を確認する" }).waitFor();
  expect(await page.getByRole("heading", { name: "会話の保持期間" }).count() === 0, "保持期間の変更欄は園長だけ");
  await step("settings › 副管理者にはナビ「園の管理」と利用状況の欄があり、保持期間の欄はない", { screen: "settings", fullPage: true });

  await signIn(page, context, login, owner, expect);
  await visibleNavigation(page).getByRole("link", { name: "園の管理", exact: true }).waitFor();
  await step("home › 園長のナビには「園の管理」がある", { screen: "home" });

  await openSettings(page);
  await page.getByRole("link", { name: "利用状況を確認する" }).waitFor();
  await page.getByRole("heading", { name: "会話の保持期間" }).waitFor();
  await step("settings › 園長には利用状況と保持期間の欄がある", { screen: "settings", fullPage: true });
}
