import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";

export const feature = "ai-compose";
export const screens = ["home", "mail", "seisaku", "youroku", "geki", "nurie", "illust"];

const TITLE = "園のAIの設定が必要です。";
const SETTINGS_LINK = "AIの設定を開く";
const FILLS = {
  ...COMPOSE_FILLS,
  mail: async (page) => {
    await page.getByLabel("受信したメール").fill("園庭開放は中止です。振替日は未定です。");
    await page.getByLabel("返信で伝える要点").fill("了解した。振替日が決まってから案内する。");
  },
};
const APPS = ["mail", "seisaku", "youroku", "geki", "nurie", "illust"];

async function blockAiKeys(page) {
  await page.route(/\/api\/v1\/organizations$/u, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const aiKeys = { blockedFeatureIds: APPS, failingProviders: [] };
    await route.fulfill({ response, json: { ...body, organizations: body.organizations.map((garden) => ({ ...garden, aiKeys })) } });
  });
}

export default async function aiKeyNotices({ page, context, run, step, login, signedInHome, seed, addMember, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const owner = await seed({ verified: true, garden: "検証いちょう園", role: "owner", name: "検証 園長" });
  const member = await seed({ verified: true, name: "検証 保育士" });
  await addMember(member, owner.garden, "member");
  await blockAiKeys(page);

  expect(await login(owner) === 200, "園長のログインに失敗した");
  await signedInHome();
  await page.getByText("園のAIの設定が必要なAppがあります", { exact: true }).waitFor();
  await step("home › 園のキーがないことを園長に知らせ、設定への入口を出す", { screen: "home", fullPage: false });
  await page.getByRole("link", { name: SETTINGS_LINK, exact: true }).click();
  await page.getByRole("region", { name: "AIのAPIキー" }).waitFor();

  for (const app of APPS) {
    await page.goto(`/ai/${app}`);
    await page.getByText(TITLE, { exact: true }).waitFor();
    expect(await page.getByText(TITLE, { exact: true }).count() === 1, `${app}: 案内は1つだけ`);
    expect(await page.getByRole("link", { name: SETTINGS_LINK, exact: true }).count() === 1, `${app}: 園長には設定への入口を出す`);
    await FILLS[app](page);
    expect(await page.getByRole("textbox").evaluateAll((fields) => fields.some((field) => !field.disabled && field.value !== "")), `${app}: 案内が出ていても入力できる`);
    await step(`${app} › 入力を始める前に案内を出し、入力はできる（園長）`, { screen: app });
  }

  await context.clearCookies();
  expect(await login(member) === 200, "職員のログインに失敗した");
  await signedInHome();
  await page.getByText("園のAIの設定が必要なAppがあります", { exact: true }).waitFor();
  expect(await page.getByRole("link", { name: SETTINGS_LINK, exact: true }).count() === 0, "職員には設定への入口を出さない");
  await step("home › 職員には、園長へ伝えることを勧める", { screen: "home", fullPage: false });
  await page.goto("/ai/mail");
  await page.getByText("園長（管理者）に「設定の画面で、AIのAPIキーを確かめてほしい」と伝えてください。", { exact: false }).waitFor();
  expect(await page.getByRole("link", { name: SETTINGS_LINK, exact: true }).count() === 0, "職員の作成画面にも設定への入口を出さない");
  await step("mail › 入力を始める前に、園長へ伝えることを勧める（職員）", { screen: "mail" });
}
