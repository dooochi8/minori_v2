import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";
import { expectJellyArrival } from "./support/jelly.mjs";
import { settleMotion } from "./support/motion.mjs";

export const feature = "ai-compose";
export const screens = ["mail", "geki", "seisaku", "youroku", "nurie", "illust", "kotoba", "otayori", "denwa", "hiyari", "asobi", "hattatsu", "ehon"];

const MAIL_FILL = async (page) => {
  await page.getByLabel("受信したメール").fill("園庭開放は中止です。振替日は未定です。");
  await page.getByLabel("返信で伝える要点").fill("了解した。振替日が決まってから案内する。");
};

const SCREENS = [
  { screen: "mail", path: "/ai/mail", inputHeading: "返信の材料を入力", button: "返信文面を生成", heading: "#mail-generated-title", fill: MAIL_FILL, reducedMotion: "no-preference" },
  { screen: "geki", path: "/ai/geki", inputHeading: "劇の条件を入力", button: "劇脚本を生成", heading: "#geki-result-title", reducedMotion: "no-preference", regenerate: "劇脚本を再生成", savedResult: (page) => page.locator("#geki-result-title ~ details > summary").getByText("AIが生成したままの台本", { exact: true }) },
  { screen: "seisaku", path: "/ai/seisaku", inputHeading: "製作の材料を入力", button: "製作レシピを生成", heading: "#seisaku-result-title", reducedMotion: "reduce" },
  { screen: "youroku", path: "/ai/youroku", inputHeading: "指導要録の材料を入力", button: "指導要録を生成", heading: "#youroku-source-title", reducedMotion: "no-preference" },
  { screen: "nurie", path: "/ai/nurie", inputHeading: "ぬりえの題材を入力", button: "ぬりえを生成", heading: ".image-generation-heading", reducedMotion: "no-preference", savedResult: (page) => page.locator(".image-generation-frame img") },
  { screen: "illust", path: "/ai/illust", inputHeading: "イラストの題材を入力", button: "イラストを生成", heading: ".image-generation-heading", reducedMotion: "reduce" },
  { screen: "kotoba", path: "/ai/kotoba", inputHeading: "言葉や状況を入力", button: "言い方を生成", heading: "#kotoba-result-title", reducedMotion: "no-preference" },
  { screen: "otayori", path: "/ai/otayori", inputHeading: "お便りの材料を入力", button: "お便りを生成", heading: "#otayori-result-title", reducedMotion: "no-preference" },
  { screen: "denwa", path: "/ai/denwa", inputHeading: "電話の内容を入力", button: "電話の台本を生成", heading: "#denwa-result-title", reducedMotion: "no-preference" },
  { screen: "hiyari", path: "/ai/hiyari", inputHeading: "ヒヤリハットの出来事を入力", button: "報告の下書きを生成", heading: "#hiyari-result-title", reducedMotion: "no-preference" },
  { screen: "asobi", path: "/ai/asobi", inputHeading: "遊びの条件を入力", button: "遊びの案を生成", heading: "#asobi-result-title", reducedMotion: "no-preference" },
  { screen: "hattatsu", path: "/ai/hattatsu", inputHeading: "困っている場面を入力", button: "関わり方の案を生成", heading: "#hattatsu-result-title", reducedMotion: "no-preference" },
  { screen: "ehon", path: "/ai/ehon", inputHeading: "絵本の条件を入力", button: "絵本を探す", heading: "#ehon-result-title", reducedMotion: "no-preference" },
];

const RUN_DETAIL = /\/api\/v1\/ai-runs\/[^/]+$/u;
const ENDINGS = {
  failed: { status: "failed", outcome: { kind: "failed", code: "provider_error" } },
  cancelled: { status: "cancelled", outcome: { kind: "cancelled", code: null } },
};
const ENDING_HEADINGS = { mail: { failed: "返信文面を作成できませんでした" }, nurie: { cancelled: "この実行はキャンセルされました" } };

async function openAndConfirm(page, target) {
  await page.emulateMedia({ reducedMotion: target.reducedMotion });
  await page.goto(target.path);
  await page.getByRole("heading", { name: target.inputHeading, exact: true }).waitFor();
  await (target.fill ?? COMPOSE_FILLS[target.screen])(page);
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  const generate = page.getByRole("button", { name: target.button, exact: true });
  await generate.waitFor();
  return generate;
}

async function waitForGenerationEnd(page, target, expect) {
  const progress = page.locator(".compose-layout__result > .generation-progress");
  await progress.first().waitFor({ timeout: 10_000 }).catch(() => undefined);
  const finished = await progress.first().waitFor({ state: "detached", timeout: 60_000 }).then(() => true, () => false);
  expect(finished, `${target.screen}: 生成が終わって進み具合が消えるはず`);
}

async function readMark(page, target) {
  await settleMotion(page);
  return page.locator(target.heading).first().evaluate((heading) => {
    const mark = heading.querySelector(".generation-done-mark");
    if (mark === null) return null;
    const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT, { acceptNode: (node) => node.textContent.trim() !== "" && !mark.contains(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT });
    let text = null;
    while (walker.nextNode()) text = walker.currentNode;
    const range = document.createRange();
    range.selectNodeContents(text);
    const rects = [...range.getClientRects()];
    const last = rects[rects.length - 1];
    const own = mark.getBoundingClientRect();
    const style = getComputedStyle(mark);
    return {
      gap: own.left - last.right,
      centerOffset: (own.top + own.height / 2) - (last.top + last.height / 2),
      width: own.width,
      height: own.height,
      fontSize: Number.parseFloat(getComputedStyle(heading).fontSize),
      color: style.color,
      successInk: getComputedStyle(document.documentElement).getPropertyValue("--app-success-ink").trim(),
      hidden: mark.querySelector(".jelly-icon").getAttribute("aria-hidden"),
      headingText: heading.textContent,
    };
  });
}

async function verifySuccess({ page, target, step, expect }) {
  const generate = await openAndConfirm(page, target);
  expect(await page.locator(".generation-done-mark").count() === 0, `${target.screen}: 生成前はチェックを出さないはず`);
  const reduced = target.reducedMotion === "reduce";
  const arrived = await expectJellyArrival(expect, page, `${target.heading} .generation-done-mark .jelly-icon`, `${target.screen} › できた印`, !reduced, async () => {
    await generate.click();
    await waitForGenerationEnd(page, target, expect);
  });
  const shown = await page.locator(`${target.heading} .generation-done-mark`).first().waitFor({ timeout: 10_000 }).then(() => true, () => false);
  expect(shown, `${target.screen}: 生成が成功したら見出しの横にチェックを出すはず`);
  const mark = await readMark(page, target);
  expect(mark !== null && mark.hidden === "true", `${target.screen}: チェックは読み上げないはず: ${JSON.stringify(mark)}`);
  expect(mark.gap >= 2 && mark.gap <= mark.fontSize * 0.6 && Math.abs(mark.centerOffset) <= mark.height / 2,
    `${target.screen}: チェックは見出しの最後の文字のすぐ右、同じ行の高さに並ぶはず: ${JSON.stringify(mark)}`);
  expect(mark.width <= mark.fontSize && mark.width >= 10, `${target.screen}: チェックは見出しの文字を超えない大きさのはず: ${JSON.stringify(mark)}`);
  expect(await page.locator(".generation-done-mark").count() === 1, `${target.screen}: チェックは結果の見出しの1つだけのはず`);
  await page.locator(target.heading).first().scrollIntoViewIfNeeded();
  await step(`${reduced ? "reduced-motion の " : ""}${target.screen} › ボタン「${target.button}」→ 見出し「${mark.headingText}」の右に小さなチェック${reduced ? "（動きなし）" : `（${arrived.movedFrames}フレーム動いて止まる）`}`, { screen: target.screen });

  if (target.regenerate) {
    expect(target.savedResult !== undefined, `${target.screen}: 再生成を確かめる画面には、保存済みの結果が出たと分かる savedResult が要る`);
    const before = new URL(page.url()).searchParams.get("runId");
    await page.getByRole("button", { name: target.regenerate, exact: true }).click();
    const cleared = await page.locator(".generation-done-mark").waitFor({ state: "detached", timeout: 5_000 }).then(() => true, () => false);
    expect(cleared, `${target.screen}: 再生成を押したら前の結果のチェックを消すはず`);
    await page.waitForURL((url) => { const id = url.searchParams.get("runId"); return id !== null && id !== before; }, { timeout: 30_000 });
    await waitForGenerationEnd(page, target, expect);
    const again = await page.locator(`${target.heading} .generation-done-mark`).first().waitFor({ timeout: 10_000 }).then(() => true, () => false);
    expect(again, `${target.screen}: 再生成した新しい結果が成功したら、またチェックを出すはず`);
    await step(`${target.screen} › ボタン「${target.regenerate}」→ 前のチェックが消え、新しい結果の見出しにまたチェック`, { screen: target.screen });
    await page.goBack();
    await page.getByRole("button", { name: "破棄して移動", exact: true }).click();
    await page.waitForURL((url) => url.searchParams.get("runId") === before, { timeout: 10_000 });
    await target.savedResult(page).waitFor({ timeout: 10_000 });
    await settleMotion(page);
    expect(await page.locator(".generation-done-mark").count() === 0, `${target.screen}: ブラウザの戻るで前の結果へ戻ったらチェックを出さないはず`);
    await step(`${target.screen} › ブラウザの戻る →「破棄して移動」→ 前の結果は見出しだけで、チェックは出さない`, { screen: target.screen });
  }

  if (target.savedResult) {
    await page.reload();
    await target.savedResult(page).waitFor({ timeout: 10_000 });
    await settleMotion(page);
    expect(await page.locator(".generation-done-mark").count() === 0, `${target.screen}: 開き直した保存済みの結果にはチェックを出さないはず`);
    await step(`${target.screen} › 再読み込み → 保存済みの結果は見出しだけで、チェックは出さない`, { screen: target.screen });
  }
}

async function verifyEnding({ page, target, ending, step, expect }) {
  await page.route(RUN_DETAIL, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const upstream = await route.fetch();
    const body = await upstream.json();
    if (body.status !== "succeeded") return route.fulfill({ response: upstream, json: body });
    return route.fulfill({ response: upstream, json: { ...body, ...ENDINGS[ending], result: null, artifact_ids: [] } });
  });
  const generate = await openAndConfirm(page, target);
  await generate.click();
  await waitForGenerationEnd(page, target, expect);
  const endHeading = ENDING_HEADINGS[target.screen][ending];
  const reached = await page.getByRole("heading", { name: endHeading, exact: true }).waitFor({ timeout: 10_000 }).then(() => true, () => false);
  expect(reached, `${target.screen}: ${ending} の実行は「${endHeading}」で終わるはず`);
  await settleMotion(page);
  expect(await page.locator(".generation-done-mark").count() === 0, `${target.screen}: ${ending} で終わった生成ではチェックを出さないはず`);
  await page.unroute(RUN_DETAIL);
  await step(`${target.screen} › 実行が ${ending} で終わる → 「${endHeading}」で、チェックは出さない`, { screen: target.screen });
}

export default async function generationDoneMark({ page, run, step, login, signedInHome, seed, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic` か `launch --ai-env` で起動した run が必要");
  const user = await seed({ verified: true, garden: "完了しるし園", role: "owner" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  for (const target of SCREENS) await verifySuccess({ page, target, step, expect });
  await verifyEnding({ page, target: SCREENS.find((target) => target.screen === "mail"), ending: "failed", step, expect });
  await verifyEnding({ page, target: SCREENS.find((target) => target.screen === "nurie"), ending: "cancelled", step, expect });
  await page.emulateMedia({ reducedMotion: "no-preference" });
}
