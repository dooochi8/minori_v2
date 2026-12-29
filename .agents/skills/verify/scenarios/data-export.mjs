import { settleMotion } from "./support/motion.mjs";

export const feature = "garden-admin";
export const screens = ["runs", "members"];

const GARDEN = "検証つばき園";

async function open(page, context, login, signedInHome, user, path, heading, expect) {
  await context.clearCookies();
  expect(await login(user) === 200, `${user.name} のログインに失敗した`);
  await signedInHome();
  await page.goto(path);
  await page.getByRole("heading", { name: heading, exact: true, level: 1 }).waitFor();
}

async function download(page, region, format) {
  await region.getByLabel(format).check();
  const pending = page.waitForEvent("download");
  await region.getByRole("button", { name: "書き出す", exact: true }).click();
  const file = await pending;
  const stream = await file.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return { name: file.suggestedFilename(), text: Buffer.concat(chunks).toString("utf8") };
}

async function postExport(page, organizationId) {
  return page.evaluate(async (id) => {
    const response = await fetch("/api/v1/exports", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
      body: JSON.stringify({ organization_id: id, scope: "organization_management", format: "json" }),
    });
    return { status: response.status, code: (await response.json()).code };
  }, organizationId);
}

export default async function dataExport({ page, context, step, login, signedInHome, seed, addMember, expect }) {
  const owner = await seed({ verified: true, garden: GARDEN, role: "owner", name: "検証 園長" });
  const admin = await seed({ verified: true, name: "検証 副園長" });
  const member = await seed({ verified: true, name: "検証 保育士" });
  await addMember(admin, owner.garden, "admin");
  await addMember(member, owner.garden, "member");

  await open(page, context, login, signedInHome, member, "/runs", "AI結果", expect);
  const history = page.getByRole("region", { name: "自分の履歴を書き出す" });
  await history.waitFor();
  const savedMark = history.locator(".jelly-done-mark[data-done]");
  const markShown = savedMark.waitFor({ state: "attached", timeout: 10_000 }).then(() => true, () => false);
  const markdown = await download(page, history, "Markdown（読みやすい文書）");
  expect(/^minori-history-\d{8}T\d{6}Z\.md$/u.test(markdown.name), `本人の履歴のファイル名: ${markdown.name}`);
  expect(markdown.text.startsWith("# minori 書き出し：本人の履歴"), "Markdown の見出しで始まる");
  await history.getByText(`${markdown.name} のダウンロードを始めました。`, { exact: true }).waitFor();
  expect(await markShown, "書き出して保存できたら、ボタンの矢印がチェックに変わる");
  await settleMotion(page);
  await step("runs › ボタン「書き出す」（member が自分の履歴を Markdown で保存）→ 矢印がチェックに変わる", { screen: "runs" });
  await savedMark.waitFor({ state: "detached", timeout: 4_000 });
  await page.route("**/api/v1/exports", (route) => route.request().method() === "POST"
    ? route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ code: "UNAVAILABLE", message: "検証用" }) })
    : route.continue());
  await history.getByRole("button", { name: "書き出す", exact: true }).click();
  await history.getByText("書き出せませんでした。時間をおいてもう一度お試しください。", { exact: true }).waitFor();
  expect(await history.locator(".jelly-done-mark[data-done]").count() === 0, "書き出せなかったときは矢印のまま");
  await page.unroute("**/api/v1/exports");

  await open(page, context, login, signedInHome, owner, "/members", "園の管理", expect);
  const management = page.getByRole("region", { name: "園の管理データを書き出す" });
  await management.waitFor();
  const json = await download(page, management, "JSON（ほかのアプリで読み込む）");
  const exported = JSON.parse(json.text);
  expect(exported.scope === "organization_management", "園の管理データの範囲");
  expect(exported.organization.name === GARDEN, `園名: ${exported.organization.name}`);
  expect(exported.members.length === 3, `メンバーは3人: ${exported.members.length}`);
  await step("members › ボタン「書き出す」（owner が園の管理データを JSON で保存）", { screen: "members" });

  await open(page, context, login, signedInHome, admin, "/members", "園の管理", expect);
  await page.getByRole("heading", { name: "メンバー", exact: true }).waitFor();
  expect(await page.getByRole("region", { name: "園の管理データを書き出す" }).count() === 0, "admin には園の管理データの書き出しを出さない");
  const denied = await postExport(page, owner.garden.organizationId);
  expect(denied.status === 403 && denied.code === "EXPORT_FORBIDDEN", `admin の API での書き出しは403のはず: ${JSON.stringify(denied)}`);
  await step("members › admin には書き出しがなく、API でも403", { screen: "members" });
}
