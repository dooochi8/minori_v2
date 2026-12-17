import { nextFrames } from "./support/press.mjs";

export const feature = "home-shell";
export const screens = ["home", "settings"];

const GARDEN = "検証あおい園";
const STAFF_LINKS = ["ホーム", "AI結果", "園の共有", "設定"];
const NAVIGATION_NAME = /^(メインナビゲーション|モバイルナビゲーション)$/u;

function visibleNavigation(page) {
  return page.getByRole("navigation", { name: NAVIGATION_NAME }).filter({ visible: true });
}

function managementLink(page) {
  return visibleNavigation(page).getByRole("link", { name: "園の管理", exact: true });
}

function gardensFetched(page) {
  return page.waitForEvent("requestfinished", {
    predicate: async (request) => new URL(request.url()).pathname === "/api/v1/organizations" && (await request.response())?.ok() === true,
  });
}

async function signIn({ page, context, login, signedInHome, expect }, user) {
  await context.clearCookies();
  expect(await login(user) === 200, `${user.name} のログインに失敗した`);
  await signedInHome();
  await page.goto("/");
  await page.getByRole("region", { name: "所属する園" }).getByText(GARDEN).waitFor();
}

async function openSettings(page) {
  console.error("---- openSettings");
  try { return await openSettingsInner(page); } catch (error) {
    console.error(`DIAG url=${page.url()}`);
    console.error(`DIAG body=${(await page.locator("body").innerText().catch((e) => String(e))).slice(0, 1500)}`);
    throw error;
  }
}

async function openSettingsInner(page) {
  const gardens = gardensFetched(page);
  const [, count] = await Promise.all([gardens, (async () => {
    await visibleNavigation(page).getByRole("link", { name: "設定", exact: true }).click();
    await page.getByRole("heading", { name: "設定", exact: true, level: 1 }).waitFor();
    return managementLink(page).count();
  })()]);
  await nextFrames(page);
  return count;
}

export default async function staffNavigation(scenario) {
  const { page, step, seed, addMember, expect } = scenario;
  await page.addInitScript(() => {
    const orig = AbortController.prototype.abort;
    AbortController.prototype.abort = function (...a) { console.log("ABORT " + location.pathname + " " + (new Error().stack ?? "").split("\n").slice(1, 5).map((l) => l.trim().replace(/http:\/\/localhost:15173/g, "").replace(/\?v=\w+/g, "")).join(" | ")); return orig.apply(this, a); };
  });
  const t0 = Date.now();
  const log = (kind, r, extra = "") => { if (r.url().includes("/api/")) console.error(`[${Date.now() - t0}ms] ${kind} ${r.method()} ${new URL(r.url()).pathname} ${extra}`); };
  page.on("request", (r) => log("request", r));
  page.on("requestfinished", async (r) => log("finished", r, String((await r.response())?.status())));
  page.on("response", (r) => log("response", r.request(), String(r.status())));
  page.on("requestfailed", (r) => log("failed", r, r.failure()?.errorText));
  page.on("console", (m) => console.error(`[${Date.now() - t0}ms] console.${m.type()} ${m.text()}`));
  page.on("pageerror", (e) => console.error(`[${Date.now() - t0}ms] pageerror ${e.message}`));
  page.on("framenavigated", (f) => { if (f === page.mainFrame()) console.error(`[${Date.now() - t0}ms] nav ${f.url()}`); });
  const owner = await seed({ verified: true, garden: GARDEN, role: "owner", name: "検証 園長" });
  const staff = await seed({ verified: true, name: "検証 保育士" });
  const admin = await seed({ verified: true, name: "検証 主任" });
  addMember(staff, owner.garden, "member");
  addMember(admin, owner.garden, "admin");

  await signIn(scenario, staff);
  expect(await managementLink(page).count() === 0, "職員のナビに「園の管理」を出さない");
  for (const name of STAFF_LINKS) {
    expect(await visibleNavigation(page).getByRole("link", { name, exact: true }).count() === 1, `職員のナビにも「${name}」を出す`);
  }
  await step("home › 職員のナビに「園の管理」がない", { screen: "home" });

  expect(await openSettings(page) === 0, "設定へ移った直後も職員のナビに「園の管理」を出さない");
  expect(await page.getByRole("link", { name: "利用状況を確認する" }).count() === 0, "職員の設定に「利用状況を確認する」を出さない");
  expect(await page.getByRole("heading", { name: "会話の保持期間" }).count() === 0, "職員の設定に保持期間の変更欄を出さない");
  expect(await managementLink(page).count() === 0, "設定でも職員のナビに「園の管理」を出さない");
  await step("settings › 職員には利用状況と保持期間の欄がない", { screen: "settings", fullPage: true });

  await signIn(scenario, admin);
  await managementLink(page).waitFor();
  await step("home › 副管理者のナビには「園の管理」がある", { screen: "home" });
  expect(await openSettings(page) === 1, "設定へ移った直後も副管理者のナビに「園の管理」を出したまま");
  await page.getByRole("link", { name: "利用状況を確認する" }).waitFor();
  expect(await page.getByRole("heading", { name: "会話の保持期間" }).count() === 0, "保持期間の変更欄は園長だけ");
  await step("settings › 副管理者には利用状況の欄があり、保持期間の欄はない", { screen: "settings", fullPage: true });

  await signIn(scenario, owner);
  await managementLink(page).waitFor();
  await step("home › 園長のナビには「園の管理」がある", { screen: "home" });
  expect(await openSettings(page) === 1, "設定へ移った直後も園長のナビに「園の管理」を出したまま");
  await page.getByRole("link", { name: "利用状況を確認する" }).waitFor();
  await page.getByRole("heading", { name: "会話の保持期間" }).waitFor();
  await step("settings › 園長には利用状況と保持期間の欄がある", { screen: "settings", fullPage: true });
}
