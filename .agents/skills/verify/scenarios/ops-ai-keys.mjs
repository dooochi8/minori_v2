import { LOCAL_AI_KEYS } from "../../../../scripts/verify-app-ai-keys.mjs";

export const feature = "ops-console";
export const screens = ["settings", "ops"];

export default async function opsAiKeys({ page, context, run, step, login, signedInHome, seed, grantOperator, failAiKey, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const owner = await seed({ verified: true, garden: "検証くるみ園", role: "owner", name: "検証 園長" });
  const neighbour = await seed({ verified: true, garden: "検証どんぐり園", role: "owner", name: "検証 隣の園長" });
  const operator = await seed({ verified: true, name: "検証 運営" });
  await grantOperator(operator);

  const signIn = async (user) => {
    await context.clearCookies();
    expect(await login(user) === 200, `${user.name} のログインに失敗した`);
    await signedInHome();
  };
  const organizations = page.getByRole("region", { name: "園", exact: true });
  const rowOf = (user) => organizations.getByRole("row").filter({ hasText: user.garden.organizationId });
  const keyStatus = (user, provider, label) => rowOf(user).getByRole("listitem").filter({ hasText: provider }).getByText(label, { exact: true }).waitFor();
  const readKeys = (user) => page.evaluate(async (id) => {
    const response = await fetch("/api/v1/ops/overview", { credentials: "same-origin", cache: "no-store" });
    return (await response.json()).organizations.find((garden) => garden.id === id).ai_keys;
  }, user.garden.organizationId);
  const expectKeys = async (user, expected) => {
    const shown = JSON.stringify(await readKeys(user));
    expect(shown === JSON.stringify(expected), `運営の応答は事業者ごとの状態だけのはず: ${shown}`);
  };

  const linesOf = (element) => element.evaluate((node) => {
    const range = document.createRange();
    range.selectNodeContents([...node.childNodes].find((child) => child.nodeType === Node.TEXT_NODE));
    return new Set([...range.getClientRects()].map((rect) => rect.top)).size;
  });

  await signIn(operator);
  await page.goto("/ops");
  await organizations.getByRole("columnheader", { name: "APIキー", exact: true }).waitFor();
  await page.setViewportSize({ width: 1280, height: 800 });
  expect(await linesOf(rowOf(owner).getByRole("cell", { name: "有効", exact: true })) === 1, "幅1280で園の状態「有効」は1行のはず");
  await page.setViewportSize({ width: 1024, height: 800 });
  expect(await linesOf(rowOf(owner).getByRole("rowheader")) === 1, "幅1024で園名は1行のはず");
  await page.setViewportSize({ width: 1280, height: 800 });
  await keyStatus(owner, "Claude", "未登録");
  await keyStatus(owner, "Gemini", "未登録");
  await step("ops › 区域「園」の APIキーの列（どちらも未登録）", { screen: "ops" });

  await signIn(owner);
  await page.goto("/settings#ai-keys");
  const claude = page.getByRole("region", { name: "AIのAPIキー" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Claude", exact: true }) });
  await claude.getByRole("button", { name: "Claudeのキーを登録する", exact: true }).click();
  await claude.getByLabel("ClaudeのAPIキー", { exact: true }).fill(LOCAL_AI_KEYS.confirmed);
  await claude.getByLabel("minoriのパスワード").fill(owner.password);
  await claude.getByRole("button", { name: "確かめて登録する", exact: true }).click();
  await claude.getByText("使えます", { exact: true }).waitFor();
  await step("settings › 園長が Claude のキーを登録して「使えます」", { screen: "settings" });

  await signIn(operator);
  await page.goto("/ops");
  await keyStatus(owner, "Claude", "使えます");
  await keyStatus(owner, "Gemini", "未登録");
  await keyStatus(neighbour, "Claude", "未登録");
  await expectKeys(owner, { anthropic: "usable", google: "unregistered" });
  await step("ops › 園長が登録した後は Claude だけ「使えます」、隣の園は「未登録」のまま", { screen: "ops" });

  await failAiKey(owner.garden, "anthropic", { kind: "billing_blocked", status: "usable" });
  await page.getByRole("button", { name: "最新の情報を取得", exact: true }).click();
  await organizations.getByText("APIキーの「使えます」は、直近の生成が支払いなどの理由で断られていても表示します。", { exact: false }).waitFor();
  await expectKeys(owner, { anthropic: "usable", google: "unregistered" });
  await keyStatus(owner, "Claude", "使えます");

  await failAiKey(owner.garden, "anthropic", { kind: "key_rejected", status: "needs_check" });
  await page.getByRole("button", { name: "最新の情報を取得", exact: true }).click();
  await keyStatus(owner, "Claude", "要確認");
  await expectKeys(owner, { anthropic: "needs_check", google: "unregistered" });
  const cell = rowOf(owner).getByRole("cell").filter({ has: page.getByRole("listitem").filter({ hasText: "Claude" }) });
  expect(await cell.count() === 1, "APIキーの欄は1つのはず");
  expect(await cell.locator("a, button, input, select, textarea").count() === 0, "APIキーの欄に操作を置かない");
  const html = await organizations.innerHTML();
  for (const hidden of [LOCAL_AI_KEYS.confirmed, LOCAL_AI_KEYS.confirmed.slice(-4), owner.name]) {
    expect(!html.includes(hidden), "キーの値・末尾の文字・登録した人の名前を園の表に出さない");
  }
  await step("ops › 事業者に断られたキーは「要確認」。値・末尾・登録した人・操作は出ない", { screen: "ops" });

  await page.setViewportSize({ width: 320, height: 720 });
  await cell.scrollIntoViewIfNeeded();
  await keyStatus(owner, "Claude", "要確認");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "幅320でも画面は横にあふれない");
  expect(await rowOf(owner).evaluate((row) => {
    const frame = row.closest(".ops-table-scroll");
    frame.scrollLeft = 0;
    frame.scrollLeft = 40;
    return frame.scrollLeft;
  }) === 40, "幅320では表の中が横に動く");
  await cell.scrollIntoViewIfNeeded();
  await step("ops › 幅320の APIキーの列（表の中で横に動く）", { screen: "ops", fullPage: false });
}
