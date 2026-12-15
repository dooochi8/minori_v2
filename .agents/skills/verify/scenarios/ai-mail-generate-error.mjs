export const feature = "ai-compose";
export const screens = ["mail"];

const fixture = { originalEmail: "園庭開放は中止です。振替日は未定です。", replyPoints: "了解した。振替日が決まってから案内する。" };

export default async function aiMailGenerateError({ page, run, step, login, account, options, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic` か `launch --ai-env` で起動した run が必要");
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await page.getByText("ログイン中", { exact: true }).waitFor();

  const posts = [];
  let acceptance = "rejected";
  await page.route(/\/api\/v1\/(organizations\/[^/]+\/ai-runs|ai-runs\/[^/]+\/regenerations)$/u, (route) => {
    if (route.request().method() !== "POST") return route.continue();
    posts.push(acceptance);
    if (acceptance === "fail-run") return route.continue();
    if (acceptance === "rejected") return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ code: "INVALID_FEATURE_INPUT", message: "検証用の受付拒否" }) });
    return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ code: "INTERNAL", message: "検証用の失敗" }) });
  });
  await page.route(/\/api\/v1\/ai-runs\/[^/]+$/u, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const upstream = await route.fetch();
    const body = await upstream.json();
    if (body.status !== "succeeded") return route.fulfill({ response: upstream, json: body });
    return route.fulfill({ response: upstream, json: { ...body, status: "failed", outcome: { kind: "failed", code: "provider_error" }, result: null, artifact_ids: [] } });
  });

  await page.goto("/ai/mail");
  await page.getByRole("heading", { name: "返信の材料を入力", exact: true }).waitFor();
  await page.getByLabel("受信したメール").fill(fixture.originalEmail);
  await page.getByLabel("返信で伝える要点").fill(fixture.replyPoints);
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("heading", { name: "入力内容を確認しました", exact: true }).waitFor();

  async function generateUntilNotice(button, name) {
    await page.getByRole("button", { name: button, exact: true }).click();
    const heading = page.getByRole("heading", { name, exact: true });
    await heading.waitFor({ timeout: 60_000 });
    const notice = page.getByRole("alert").filter({ has: heading });
    const box = await notice.boundingBox();
    const viewport = page.viewportSize();
    expect(box !== null && box.y >= 0 && box.y + Math.min(box.height, 120) <= viewport.height, `生成のエラーは画面内に見えるはず: ${JSON.stringify({ box, viewport })}`);
    expect(await notice.evaluate((element) => element === document.activeElement), "生成のエラーの通知へフォーカスが移るはず");
    return notice;
  }

  async function expectRejected(button) {
    const rejected = await generateUntilNotice(button, "生成の依頼は受け付けられませんでした");
    const text = await rejected.textContent();
    expect(text.includes("生成していません") && !/表示できません|二重/u.test(text), `受付拒否は閲覧の失敗や受付不明と別の文言のはず: ${text}`);
    expect(await page.getByRole("button", { name: button, exact: true }).isEnabled(), "受付されなかったあとは、もう一度生成できるはず");
    expect(await page.getByLabel("受信したメール").inputValue() === fixture.originalEmail && await page.getByLabel("返信で伝える要点").inputValue() === fixture.replyPoints, "受付されなかったあとも入力は残るはず");
  }

  await expectRejected("返信文面を生成");
  await step("mail › 生成のPOSTが400 → 受付されなかった通知が画面内に出て、入力を保ったまま生成できる", { screen: "mail" });

  acceptance = "fail-run";
  const failed = await generateUntilNotice("返信文面を生成", "返信文面を作成できませんでした");
  const failedText = await failed.textContent();
  expect(!/受付|二重/u.test(failedText) && failedText.includes("もう一度生成"), `処理の失敗には再生成の案内だけを出すはず: ${failedText}`);
  expect(await page.getByRole("button", { name: "返信文面を再生成", exact: true }).isEnabled(), "処理が失敗したあとは、もう一度生成できるはず");
  await step("mail › 生成の処理が失敗 → 作成できなかった通知が画面内に出て、再生成できる", { screen: "mail" });

  acceptance = "rejected";
  await expectRejected("返信文面を再生成");
  await step("mail › 再生成のPOSTが400 → 受付されなかった通知が出て、前の結果を保ったまま再生成できる", { screen: "mail" });

  acceptance = "server-error";
  const unknown = await generateUntilNotice("返信文面を再生成", "受付されたか確認できません");
  const unknownText = await unknown.textContent();
  expect(unknownText.includes("二重に作らないよう") && unknownText !== failedText, `受付不明は処理の失敗と別の文言のはず: ${unknownText}`);
  const actions = await unknown.getByRole("button").allTextContents();
  const action = await unknown.getByRole("button", { name: "同じ内容で受付を確認", exact: true }).boundingBox();
  const viewport = page.viewportSize();
  expect(action !== null && action.y >= 0 && action.y + action.height <= viewport.height, `受付不明の操作ボタンも画面内に見えるはず: ${JSON.stringify({ action, viewport })}`);
  expect(actions.join("/") === "同じ内容で受付を確認", `受付不明では同じ内容での確認だけを案内するはず: ${actions}`);
  expect(await page.getByRole("button", { name: "返信文面を再生成", exact: true }).isDisabled(), "受付不明のあいだは新しい生成を止めるはず");
  expect(posts.join(",") === "rejected,fail-run,rejected,server-error", `生成のPOSTは各1回だけのはず: ${posts}`);
  await step("mail › 生成APIが500 → 受付不明の通知が画面内に出て、新しい生成は止まる", { screen: "mail" });
}
