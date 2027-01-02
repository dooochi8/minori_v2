import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";
import { AI_RUN_ACCEPTANCE, AI_RUN_STATUS } from "./support/held-acceptance.mjs";

export const feature = "ai-compose";
export const screens = ["mail", "youroku"];

const KEPT = "この画面に書いた内容は保持しています。未保存の内容は、再読み込みするかログインが切れると失われます。";
const REFUSED = "「受付不明を解除」を押すと、もう一度生成できます。";

const screensUnderTest = [
  { screen: "mail", generate: "返信文面を生成", closed: "入力と編集内容を破棄しました。", startOver: "新しく入力する", first: "#mail-original-email", keeps: false },
  { screen: "youroku", generate: "指導要録を生成", closed: "入力した内容は保持しています。", startOver: "入力に戻る", first: "#youroku-grade", keeps: true },
];

export default async function aiOwnFormConfirmRefused({ page, run, step, login, signedInHome, seed, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const user = await seed({ verified: true, garden: "受付確認たんぽぽ園", role: "owner" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const api = { posts: [], post: "pass", refuseRun: false, refusals: 0 };
  await page.route(AI_RUN_ACCEPTANCE, (route) => {
    if (route.request().method() !== "POST") return route.continue();
    api.posts.push({ answer: api.post, key: route.request().headers()["idempotency-key"], body: route.request().postData() });
    if (api.post === "lost") return route.abort("connectionreset");
    if (api.post === "conflict") return route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ code: "IDEMPOTENCY_CONFLICT", message: "検証用の受付の食い違い" }) });
    return route.continue();
  });
  await page.route(AI_RUN_STATUS, (route) => {
    if (!api.refuseRun || route.request().method() !== "GET") return route.continue();
    api.refusals += 1;
    return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ code: "FORBIDDEN", message: "検証用の拒否" }) });
  });

  const button = (name) => page.getByRole("button", { name, exact: true });
  const editor = page.getByRole("region", { name: "下書きの編集と保存" });
  const focused = (locator) => locator.evaluate((element) => element === document.activeElement);

  async function readyToGenerate(screen) {
    await page.goto(`/ai/${screen}`);
    await button("確認へ進む").waitFor();
    await COMPOSE_FILLS[screen](page);
    await button("確認へ進む").click();
    await button("確認して続ける").click();
  }

  for (const { screen, generate, closed, startOver, first, keeps } of screensUnderTest) {
    const field = page.locator(screen === "mail" ? "#mail-original-email" : "#youroku-episode");
    api.posts = []; api.post = "lost";
    await readyToGenerate(screen);
    const written = await field.inputValue();
    await button(generate).click();
    await button("受付状況を確認").waitFor({ timeout: 30_000 });
    await page.getByText(KEPT).waitFor();
    expect(await button("受付不明を解除").count() === 0, `${screen}: 確かめる前から解除をすすめないはず`);
    await step(`${screen} › 生成の送信が切れた → 受付状況の確認だけを出し、書いた内容が残る条件を伝える`, { screen });

    api.post = "conflict";
    await button("受付状況を確認").click();
    const refused = page.getByText(REFUSED);
    await refused.waitFor({ timeout: 30_000 });
    expect(await focused(refused), `${screen}: 確かめた結果へフォーカスが移るはず`);
    expect(await field.inputValue() === written, `${screen}: 入力が残るはず`);
    expect(await button("受付状況を確認").isEnabled(), `${screen}: もう一度確かめられるはず`);
    await step(`${screen} › 「受付状況を確認」が409 → 入力を残したまま、確かめ直しと解除を選べる`, { screen });

    await button("受付不明を解除").click();
    const dialog = page.getByRole("dialog", { name: "受付不明を解除しますか？" });
    await dialog.waitFor();
    await step(`${screen} › 「受付不明を解除」→ 重複することがあると確かめる`, { screen });
    await dialog.getByRole("button", { name: "解除する", exact: true }).click();
    const title = page.locator(`#${screen}-generate-title`);
    await dialog.waitFor({ state: "detached" });
    expect(await focused(title), `${screen}: 解除したら、次に使う生成の欄へフォーカスが移るはず`);
    expect(await field.inputValue() === written, `${screen}: 解除しても入力が残るはず`);

    api.post = "pass";
    await button(generate).click();
    await editor.getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 60_000 });
    expect(api.posts.map(({ answer }) => answer).join(",") === "lost,conflict,pass", `${screen}: 送信は3回だけのはず: ${JSON.stringify(api.posts.map(({ answer }) => answer))}`);
    const [lost, confirmed, next] = api.posts;
    expect(lost.key === confirmed.key && lost.body === confirmed.body, `${screen}: 確かめ直しは同じ依頼を送るはず`);
    expect(next.key !== lost.key, `${screen}: 解除したあとの生成は新しい依頼のはず`);
    await step(`${screen} › 解除してもう一度生成 → 下書きができる`, { screen });

    api.refuseRun = true; api.refusals = 0;
    await readyToGenerate(screen);
    await button(generate).click();
    await page.getByText(closed).waitFor({ timeout: 30_000 });
    await step(`${screen} › 実行結果の取得が403 → 画面を閉じて理由と次の操作を出し、読み直しを繰り返さない`, { screen });
    expect(api.refusals === 1, `${screen}: 断られた結果の取得は1回だけのはず: ${api.refusals}`);
    expect(await page.getByRole("link", { name: "AI結果の履歴を開く" }).count() === (keeps ? 1 : 0), `${screen}: 入力を残すときだけ、もう一度生成する前に履歴を確かめられるはず`);
    api.refuseRun = false;
    await button(startOver).click();
    await field.waitFor();
    await page.waitForFunction((selector) => document.activeElement === document.querySelector(selector), first);
    expect(await field.inputValue() === (keeps ? written : ""), `${screen}: 入力が${keeps ? "残る" : "空になる"}はず`);
    await step(`${screen} › 「${startOver}」→ ${keeps ? "内容の残った" : "空の"}入力へ戻る`, { screen });
  }
}
