import { tabBalanceProblems, tabSpacing } from "./support/tab-spacing.mjs";
import { DEFAULT_TEXT_PX, setTextSize } from "./support/text-size.mjs";

export const feature = "home-shell";
export const screens = ["home", "settings"];

const GARDEN = "検証あおい園";
const STAFF_LINKS = ["ホーム", "AI結果", "園の共有", "設定"];
const LARGE_TEXT_PX = 20;
const NAVIGATION_NAME = /^(メインナビゲーション|モバイルナビゲーション)$/u;

function visibleNavigation(page) {
  return page.getByRole("navigation", { name: NAVIGATION_NAME }).filter({ visible: true });
}

function managementLink(page) {
  return visibleNavigation(page).getByRole("link", { name: "園の管理", exact: true });
}

function gardensSettled(page) {
  return visibleNavigation(page).and(page.locator('[aria-busy="false"]')).waitFor();
}

async function signIn({ page, context, login, signedInHome, expect }, user) {
  await context.clearCookies();
  expect(await login(user) === 200, `${user.name} のログインに失敗した`);
  await signedInHome();
  await page.goto("/");
  await page.getByRole("region", { name: "所属する園" }).getByText(GARDEN).waitFor();
}

async function expectBalancedTabsInLargeText({ page, context, step, expectNoProblems }) {
  const viewport = page.viewportSize();
  const browserSettings = await context.newCDPSession(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await setTextSize(page, browserSettings, LARGE_TEXT_PX);
  expectNoProblems("職員の 390px・文字125% のタブバーのアイコンと文字の上下の空き", tabBalanceProblems(await tabSpacing(visibleNavigation(page))));
  await step("home › 職員の 390px・文字125%：タブバーの中身が上下の真ん中", { screen: "home", fullPage: false });
  await setTextSize(page, browserSettings, DEFAULT_TEXT_PX);
  await page.setViewportSize(viewport);
}

async function openSettings({ page, expect }) {
  await visibleNavigation(page).getByRole("link", { name: "設定", exact: true }).click();
  await page.getByRole("heading", { name: "設定", exact: true, level: 1 }).waitFor();
  const count = await managementLink(page).count();
  await gardensSettled(page);
  expect(await page.getByText("園情報を表示できません", { exact: true }).count() === 0, "設定で園情報の取得に失敗していない");
  return count;
}

export default async function staffNavigation(scenario) {
  const { page, step, seed, addMember, expect } = scenario;
  const owner = await seed({ verified: true, garden: GARDEN, role: "owner", name: "検証 園長" });
  const staff = await seed({ verified: true, name: "検証 保育士" });
  const admin = await seed({ verified: true, name: "検証 主任" });
  await addMember(staff, owner.garden, "member");
  await addMember(admin, owner.garden, "admin");

  await signIn(scenario, staff);
  expect(await managementLink(page).count() === 0, "職員のナビに「園の管理」を出さない");
  for (const name of STAFF_LINKS) {
    expect(await visibleNavigation(page).getByRole("link", { name, exact: true }).count() === 1, `職員のナビにも「${name}」を出す`);
  }
  await step("home › 職員のナビに「園の管理」がない", { screen: "home" });
  await expectBalancedTabsInLargeText(scenario);

  expect(await openSettings(scenario) === 0, "設定へ移った直後も職員のナビに「園の管理」を出さない");
  expect(await page.getByRole("link", { name: "利用状況を確認する" }).count() === 0, "職員の設定に「利用状況を確認する」を出さない");
  expect(await page.getByRole("heading", { name: "会話の保持期間" }).count() === 0, "職員の設定に保持期間の変更欄を出さない");
  expect(await managementLink(page).count() === 0, "設定でも職員のナビに「園の管理」を出さない");
  await step("settings › 職員には利用状況と保持期間の欄がない", { screen: "settings", fullPage: true });

  await signIn(scenario, admin);
  await managementLink(page).waitFor();
  await step("home › 副管理者のナビには「園の管理」がある", { screen: "home" });
  expect(await openSettings(scenario) === 1, "設定へ移った直後も副管理者のナビに「園の管理」を出したまま");
  await page.getByRole("link", { name: "利用状況を確認する" }).waitFor();
  expect(await page.getByRole("heading", { name: "会話の保持期間" }).count() === 0, "保持期間の変更欄は園長だけ");
  await step("settings › 副管理者には利用状況の欄があり、保持期間の欄はない", { screen: "settings", fullPage: true });

  await signIn(scenario, owner);
  await managementLink(page).waitFor();
  await step("home › 園長のナビには「園の管理」がある", { screen: "home" });
  expect(await openSettings(scenario) === 1, "設定へ移った直後も園長のナビに「園の管理」を出したまま");
  await page.getByRole("link", { name: "利用状況を確認する" }).waitFor();
  await page.getByRole("heading", { name: "会話の保持期間" }).waitFor();
  await step("settings › 園長には利用状況と保持期間の欄がある", { screen: "settings", fullPage: true });
}
