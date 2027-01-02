import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";
import { AI_RUN_ACCEPTANCE } from "./support/held-acceptance.mjs";
import { withNewTab } from "./support/tabs.mjs";

export const feature = "ai-compose";
export const screens = ["mail", "seisaku", "settings", "runs"];

const WITHDRAWN = "外部のAI事業者へ送る許可がないため、受付状況を確認できませんでした。この画面を閉じずに、別の画面か別の端末のブラウザで minori の作成画面を開いて許可し、この画面に戻って、もう一度「受付状況を確認」を押してください。";
const screensUnderTest = [
  { screen: "mail", generate: "返信文面を生成", field: "#mail-original-email" },
  { screen: "seisaku", generate: "製作レシピを生成", field: "#seisaku-materials" },
];

export default async function aiConsentWithdrawnConfirm({ page, context, run, step, login, signedInHome, seed, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const user = await seed({ verified: true, garden: "許可確認すみれ園", role: "owner" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const posts = [];
  await page.route(AI_RUN_ACCEPTANCE, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const answer = await route.fetch();
    posts.push({ status: answer.status(), key: route.request().headers()["idempotency-key"], body: route.request().postData() });
    return posts.length === 1 ? route.abort("connectionreset") : route.fulfill({ response: answer });
  });

  const button = (name) => page.getByRole("button", { name, exact: true });
  const editor = page.getByRole("region", { name: "下書きの編集と保存" });

  const inAnotherTab = (path, operate) => withNewTab(context, async (tab) => {
    await tab.goto(path);
    await operate(tab.getByRole("region", { name: "外部のAI事業者へ送る許可" }), tab);
  });
  const withdraw = () => inAnotherTab("/settings", async (consent) => {
    await consent.getByRole("button", { name: "許可を取り消す", exact: true }).click();
    await consent.getByRole("button", { name: "許可を取り消す", exact: true }).click();
    await consent.getByText("許可を取り消しました", { exact: true }).waitFor();
  });
  const allow = (screen) => inAnotherTab(`/ai/${screen}`, async (consent, tab) => {
    await consent.getByRole("button", { name: "許可してAIを使う", exact: true }).click();
    await tab.locator("form").first().waitFor();
  });

  for (const { screen, generate, field } of screensUnderTest) {
    posts.length = 0;
    await page.goto(`/ai/${screen}`);
    await button("確認へ進む").waitFor();
    await COMPOSE_FILLS[screen](page);
    const written = await page.locator(field).inputValue();
    await button("確認へ進む").click();
    await button("確認して続ける").click();
    await button(generate).click();
    await button("受付状況を確認").waitFor({ timeout: 30_000 });
    expect(posts[0].status === 202, `${screen}: 最初の送信はサーバーで受け付けられているはず: ${posts[0].status}`);
    await step(`${screen} › 生成は受け付けられたが、返事が途中で切れた → 受付状況の確認だけを出す`, { screen });

    await withdraw();
    await button("受付状況を確認").click();
    const refused = page.getByText(WITHDRAWN, { exact: true });
    await refused.waitFor({ timeout: 30_000 });
    expect(posts[1].status === 403, `${screen}: 許可がない間の確かめ直しは403のはず: ${posts[1].status}`);
    expect(await refused.evaluate((element) => element === document.activeElement), `${screen}: 確かめた結果へフォーカスが移るはず`);
    expect(await page.locator(field).inputValue() === written, `${screen}: 入力が残るはず`);
    expect(await button("受付状況を確認").isEnabled(), `${screen}: もう一度確かめられるはず`);
    expect(await button(generate).count() === 0 || await button(generate).isDisabled(), `${screen}: 受付が分からない間は、新しく生成できないはず`);
    await step(`${screen} › 別の画面で許可を取り消してから「受付状況を確認」→ 入力を残し、許可してから確かめ直すよう伝える`, { screen });

    await allow(screen);
    await button("受付状況を確認").click();
    await editor.getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 60_000 });
    expect(posts.map(({ status }) => status).join(",") === "202,403,202", `${screen}: 送信は3回だけのはず: ${JSON.stringify(posts.map(({ status }) => status))}`);
    expect(posts.every(({ key, body }) => key === posts[0].key && body === posts[0].body), `${screen}: 確かめ直しは同じ依頼を送るはず`);
    await step(`${screen} › 別の画面で許可し直してから「受付状況を確認」→ 最初の生成の下書きを開く`, { screen });
  }

  await page.goto("/runs");
  const history = page.getByRole("list", { name: "AI実行履歴" }).getByRole("link");
  await history.first().waitFor();
  expect(await history.count() === screensUnderTest.length, `生成は画面ごとに1件だけのはず: ${await history.count()}`);
  await step("runs › 履歴の生成は、画面ごとに1件だけ", { screen: "runs" });
}
