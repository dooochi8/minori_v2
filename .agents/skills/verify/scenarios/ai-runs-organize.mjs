export const feature = "ai-results";
export const screens = ["mail", "runs"];

async function generateMail(page, step, message) {
  await page.goto("/ai/mail");
  await page.getByRole("heading", { name: "返信の材料を入力", exact: true }).waitFor();
  await page.getByLabel("受信したメール").fill(message);
  await page.getByLabel("返信で伝える要点").fill("確認して折り返す。");
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("heading", { name: "入力内容を確認しました", exact: true }).waitFor();
  await page.getByRole("button", { name: "返信文面を生成", exact: true }).click();
  await page.getByRole("heading", { name: "生成した返信文面", exact: true }).waitFor({ timeout: 60_000 });
  await step(`mail › ボタン「返信文面を生成」→ 履歴の元になる実行（${message}）`, { screen: "mail" });
}

function entryUpdate(page) {
  return page.waitForResponse((response) =>
    /\/api\/v1\/ai-runs\/[^/]+$/u.test(new URL(response.url()).pathname) && response.request().method() === "PATCH");
}

function historyRequest(page) {
  return page.waitForResponse((response) =>
    /\/organizations\/[^/]+\/ai-runs$/u.test(new URL(response.url()).pathname) && response.request().method() === "GET");
}

async function runIds(history) {
  const links = await history.getByRole("link").all();
  return Promise.all(links.map(async (link) => (await link.getAttribute("href"))?.split("?")[0] ?? ""));
}

export default async function aiRunsOrganize({ page, run, step, login, account, options, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await page.getByText("ログイン中", { exact: true }).waitFor();

  const title = `参観日のお知らせ ${Date.now().toString(36)}`;
  await generateMail(page, step, "遠足の持ち物を教えてください。");
  await generateMail(page, step, "参観日の時間を教えてください。");

  const history = page.getByRole("list", { name: "AI実行履歴" });
  const items = history.getByRole("listitem");
  await page.goto("/runs");
  await items.nth(1).waitFor();
  const leftoverPins = history.getByRole("button", { name: /のピン留めを外す$/u });
  while (await leftoverPins.count() > 0) {
    const unpinLeftover = entryUpdate(page);
    await leftoverPins.first().click();
    await unpinLeftover;
  }
  const initial = await runIds(history);
  expect(initial.length >= 2, `実行が2件以上並ぶはず: ${initial.length}`);
  await step("runs › 新しい順に実行が並び、各行に操作ボタンがある", { screen: "runs" });

  await items.first().getByRole("button", { name: "タイトルを変更", exact: false }).click();
  await items.first().getByLabel("タイトル（1〜80文字）").fill("   ");
  await items.first().getByRole("button", { name: "タイトルを保存", exact: true }).click();
  await items.first().getByText("タイトルは1〜80文字で入力してください。", { exact: true }).waitFor();
  await step("runs › 空白だけのタイトル → 送らずに1〜80文字を求める", { screen: "runs" });

  const renamed = entryUpdate(page);
  await items.first().getByLabel("タイトル（1〜80文字）").fill(`  ${title} `);
  await items.first().getByRole("button", { name: "タイトルを保存", exact: true }).click();
  expect((await renamed).status() === 200, "タイトルの変更は200のはず");
  await items.first().getByRole("link").getByText(title, { exact: true }).waitFor();
  await step("runs › ボタン「タイトルを保存」→ 前後の空白を除いたタイトルが行に出る", { screen: "runs" });

  const pinned = entryUpdate(page);
  await items.nth(1).getByRole("button", { name: "メール返信をピン留め", exact: true }).click();
  expect((await pinned).status() === 200, "ピン留めは200のはず");
  await items.first().getByText("ピン留め", { exact: true }).waitFor();
  await page.getByRole("status").filter({ hasText: "をピン留めしました。" }).waitFor();
  const afterPin = await runIds(history);
  expect(afterPin[0] === initial[1] && afterPin[1] === initial[0], `ピン留めした古い実行が先頭に来るはず: ${afterPin.join(",")}`);
  await step("runs › 2件目を「ピン留め」→ 先頭に移り、印が付く", { screen: "runs" });

  const unpinned = entryUpdate(page);
  await items.first().getByRole("button", { name: "メール返信のピン留めを外す", exact: true }).click();
  expect((await unpinned).status() === 200, "ピン留めの解除は200のはず");
  await items.first().getByRole("link").getByText(title, { exact: true }).waitFor();
  const afterUnpin = await runIds(history);
  expect(afterUnpin[0] === initial[0] && afterUnpin[1] === initial[1], `解除すると元の順に戻るはず: ${afterUnpin.join(",")}`);
  await step("runs › 「ピン留めを外す」→ 元の位置に戻る", { screen: "runs" });

  const archived = entryUpdate(page);
  await items.first().getByRole("button", { name: `${title}をアーカイブ`, exact: true }).click();
  expect((await archived).status() === 200, "アーカイブは200のはず");
  await page.getByRole("status").filter({ hasText: `「${title}」をアーカイブしました。` }).waitFor();
  await page.getByText(title, { exact: true }).waitFor({ state: "detached" });
  expect(!(await runIds(history)).includes(initial[0]), "アーカイブした実行は通常の一覧から消えるはず");
  await step("runs › 「アーカイブ」→ 通常の一覧から消える", { screen: "runs" });

  const archivedList = historyRequest(page);
  await page.getByLabel("表示する履歴").selectOption("archived");
  expect(new URL((await archivedList).url()).searchParams.get("archived") === "true", "アーカイブの表示は archived=true で問い合わせるはず");
  await items.first().getByRole("link").getByText(title, { exact: true }).waitFor();
  await step("runs › 表示する履歴「アーカイブ」→ アーカイブした実行だけが並ぶ", { screen: "runs" });

  const restored = entryUpdate(page);
  await items.first().getByRole("button", { name: `${title}をアーカイブから戻す`, exact: true }).click();
  expect((await restored).status() === 200, "アーカイブからの復帰は200のはず");
  await page.getByText(title, { exact: true }).waitFor({ state: "detached" });
  await step("runs › 「アーカイブから戻す」→ アーカイブの一覧から消える", { screen: "runs" });

  const backToActive = historyRequest(page);
  await page.getByLabel("表示する履歴").selectOption("active");
  await backToActive;
  await items.first().getByRole("link").getByText(title, { exact: true }).waitFor();
  const restoredIds = await runIds(history);
  expect(restoredIds[0] === initial[0], `戻した実行は元の位置に並ぶはず: ${restoredIds.join(",")}`);
  await step("runs › 表示する履歴「通常の履歴」→ 戻した実行が元の位置にある", { screen: "runs" });
}
