import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";
import { AI_RUN_ACCEPTANCE, AI_RUN_STATUS } from "./support/held-acceptance.mjs";

export const feature = "ai-compose";
export const screens = ["seisaku", "kotoba", "otayori"];

const WRITTEN = "園で先に書いておいた内容";
const HELD = "編集内容はこの画面で保持しています。次の生成に引き継ぎます。";
const KEPT = "この画面に書いた内容は保持しています。未保存の内容は、再読み込みするかログインが切れると失われます。";
const REFUSED = "「受付不明を解除」を押すと、もう一度生成できます。";

const screensUnderTest = [
  { screen: "seisaku", inputHeading: "製作の材料を入力", generate: "製作レシピを生成", regenerate: "製作レシピを再生成", field: "aim", label: "ねらい" },
  { screen: "kotoba", inputHeading: "言葉や状況を入力", generate: "言い方を生成", regenerate: "言い方を再生成", field: "points", label: "声をかけるときのポイント" },
  { screen: "otayori", inputHeading: "お便りの材料を入力", generate: "お便りを生成", regenerate: "お便りを再生成", field: "body", label: "本文" },
];

async function answerAsFailed(route) {
  const response = await route.fetch();
  const run = await response.json();
  return route.fulfill({ response, json: { ...run, status: "failed", outcome: { kind: "failed", code: "PROVIDER_FAILED" }, result: null, artifact_ids: [] } });
}

export default async function aiTextConfirmRefused({ page, run, step, login, signedInHome, seed, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const user = await seed({ verified: true, garden: "受付確認すみれ園", role: "owner" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const api = { posts: [], post: "pass", failRuns: false };
  await page.route(AI_RUN_ACCEPTANCE, (route) => {
    if (route.request().method() !== "POST") return route.continue();
    api.posts.push({ answer: api.post, key: route.request().headers()["idempotency-key"], body: route.request().postData() });
    if (api.post === "lost") return route.abort("connectionreset");
    if (api.post === "conflict") return route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ code: "IDEMPOTENCY_CONFLICT", message: "検証用の受付の食い違い" }) });
    return route.continue();
  });
  await page.route(AI_RUN_STATUS, (route) => api.failRuns && route.request().method() === "GET" ? answerAsFailed(route) : route.continue());

  const button = (name) => page.getByRole("button", { name, exact: true });
  const editor = page.getByRole("region", { name: "下書きの編集と保存" });

  for (const target of screensUnderTest) {
    const { screen } = target;
    api.posts = []; api.post = "pass"; api.failRuns = true;
    await page.goto(`/ai/${screen}`);
    await page.getByRole("heading", { name: target.inputHeading, exact: true }).waitFor();
    await page.locator(`#${screen}-${target.field}`).fill(WRITTEN);
    await COMPOSE_FILLS[screen](page);
    await button("確認へ進む").click();
    await button("確認して続ける").click();
    await button(target.generate).click();
    await page.getByText(HELD).waitFor({ timeout: 60_000 });
    await step(`${screen} › 「${target.label}」を先に書いて生成 → 失敗しても、書いた内容を保持していると伝える`, { screen });

    api.post = "lost";
    await button(target.regenerate).click();
    await button("受付状況を確認").waitFor({ timeout: 30_000 });
    await page.getByText(KEPT).waitFor();
    expect(await button("受付不明を解除").count() === 0, `${screen}: 確かめる前から解除をすすめないはず`);

    api.post = "conflict";
    await button("受付状況を確認").click();
    const refused = page.getByText(REFUSED);
    await refused.waitFor({ timeout: 30_000 });
    expect(await refused.evaluate((element) => element === document.activeElement), `${screen}: 確かめた結果へフォーカスが移るはず`);
    await page.getByText(KEPT).waitFor();
    expect(await button("受付状況を確認").isEnabled(), `${screen}: もう一度確かめられるはず`);
    expect(await button("生成状況を確認中…").isDisabled(), `${screen}: 受付が分からない間は、もう一度生成できないはず`);
    await step(`${screen} › 「受付状況を確認」が409 → 書いた内容を保持したまま、確かめ直しと解除を選べる`, { screen });

    await button("受付不明を解除").click();
    const dialog = page.getByRole("dialog", { name: "受付不明を解除しますか？" });
    await dialog.waitFor();
    await step(`${screen} › 「受付不明を解除」→ 重複することがあると確かめる`, { screen });
    await dialog.getByRole("button", { name: "解除する", exact: true }).click();
    await page.getByText(HELD).waitFor({ timeout: 30_000 });
    expect(await page.locator(`#${screen}-generate-title`).evaluate((element) => element === document.activeElement), `${screen}: 解除したら、次に使う生成の欄へフォーカスが移るはず`);

    api.post = "pass"; api.failRuns = false;
    await button(target.regenerate).click();
    await editor.getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 60_000 });
    const inherited = await editor.getByRole("textbox", { name: target.label, exact: true }).inputValue();
    expect(inherited === WRITTEN, `${screen}: 先に書いた内容が次の下書きへ引き継がれるはず: ${inherited}`);
    expect(api.posts.map(({ answer }) => answer).join(",") === "pass,lost,conflict,pass", `${screen}: 送信は4回だけのはず: ${JSON.stringify(api.posts.map(({ answer }) => answer))}`);
    const [, lost, confirmed, next] = api.posts;
    expect(lost.key === confirmed.key && lost.body === confirmed.body, `${screen}: 確かめ直しは同じ依頼を送るはず`);
    expect(next.key !== lost.key, `${screen}: 解除したあとの生成は新しい依頼のはず`);
    await step(`${screen} › 解除して再生成 → 先に書いた「${target.label}」が下書きに残る`, { screen });
  }
}
