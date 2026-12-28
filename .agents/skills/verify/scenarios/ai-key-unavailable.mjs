import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";

export const feature = "ai-compose";
export const screens = ["mail", "nurie"];

const REASON = "この園では、いまこのAI Appを使えません。園長（管理者）がAIの設定を確かめると使えるようになります。";

const APPS = [
  {
    screen: "mail", path: "/ai/mail", inputHeading: "返信の材料を入力", generate: "返信文面を生成",
    fill: async (page) => {
      await page.getByLabel("受信したメール").fill("園庭開放は中止です。振替日は未定です。");
      await page.getByLabel("返信で伝える要点").fill("了解した。振替日が決まってから案内する。");
    },
    message: `${REASON}入力と編集内容は保持しています。使えるようになってから、生成ボタンで再試行してください。`,
  },
  {
    screen: "nurie", path: "/ai/nurie", inputHeading: "ぬりえの題材を入力", generate: "ぬりえを生成",
    fill: COMPOSE_FILLS.nurie,
    message: REASON,
  },
];

export default async function aiKeyUnavailable({ page, run, step, login, signedInHome, seed, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic` か `launch --ai-env` で起動した run が必要");
  const user = await seed({ verified: true, garden: "キー未登録つくし園", role: "member" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  let keyUsable = false;
  let rejected = false;
  await page.route(/\/api\/v1\/organizations$/u, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const aiKeys = { blockedFeatureIds: rejected && !keyUsable ? ["mail", "nurie"] : [], failingProviders: [] };
    await route.fulfill({ response, json: { ...body, organizations: body.organizations.map((garden) => ({ ...garden, aiKeys })) } });
  });
  await page.route(/\/api\/v1\/organizations\/[^/]+\/ai-runs$/u, (route) => {
    if (route.request().method() !== "POST" || keyUsable) return route.continue();
    rejected = true;
    return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ code: "ORGANIZATION_AI_KEY_UNAVAILABLE", message: REASON }) });
  });

  for (const app of APPS) {
    keyUsable = false;
    rejected = false;
    await page.goto(app.path);
    await page.getByRole("heading", { name: app.inputHeading, exact: true }).waitFor();
    await app.fill(page);
    await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
    await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
    const generate = page.getByRole("button", { name: app.generate, exact: true });
    await generate.click();
    const notice = page.getByText(app.message, { exact: true });
    await notice.waitFor({ timeout: 30_000 });
    await notice.scrollIntoViewIfNeeded();
    expect(new URL(page.url()).searchParams.get("runId") === null, `${app.screen}: 受付されなかった生成は runId を持たないはず`);
    const block = page.getByText("園のAIの設定が必要です。", { exact: true }).first();
    await block.waitFor();
    await generate.waitFor({ state: "detached" });
    await step(`${app.screen} › 生成のPOSTが403（園のAIキーが使えない）→ 園長が確かめることを伝え、確かめ直すボタンを出す`, { screen: app.screen });

    keyUsable = true;
    await page.getByRole("button", { name: "もう一度確かめる", exact: true }).click();
    await page.getByText("園のAIの設定を確認できました。入力はそのまま続けられます。", { exact: true }).waitFor();
    await generate.click();
    await page.waitForURL((url) => url.searchParams.has("runId"), { timeout: 30_000 });
    await notice.waitFor({ state: "detached", timeout: 30_000 });
    await step(`${app.screen} › キーが使えるようになってから「${app.generate}」→ 入力し直さずに受付される`, { screen: app.screen });
  }
}
