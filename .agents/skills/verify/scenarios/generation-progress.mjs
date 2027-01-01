import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";
import { holdAcceptance } from "./support/held-acceptance.mjs";
import { expectJellyReplays } from "./support/jelly.mjs";
import { settleMotion } from "./support/motion.mjs";

export const feature = "ai-compose";
export const screens = ["geki", "seisaku", "youroku", "nurie", "illust", "kotoba", "otayori", "denwa", "hiyari", "asobi", "hattatsu", "ehon"];

const TEXT_LABEL = "下書きを作っています";
const IMAGE_LABEL = "画像を作っています";

const SCREENS = [
  { screen: "geki", path: "/ai/geki", inputHeading: "劇の条件を入力", button: "劇脚本を生成", label: TEXT_LABEL, reducedMotion: "no-preference", watchIcon: true },
  { screen: "seisaku", path: "/ai/seisaku", inputHeading: "製作の材料を入力", button: "製作レシピを生成", label: TEXT_LABEL, reducedMotion: "no-preference" },
  { screen: "youroku", path: "/ai/youroku", inputHeading: "指導要録の材料を入力", button: "指導要録を生成", label: TEXT_LABEL, reducedMotion: "no-preference" },
  { screen: "nurie", path: "/ai/nurie", inputHeading: "ぬりえの題材を入力", button: "ぬりえを生成", label: IMAGE_LABEL, image: true, reducedMotion: "no-preference", watchIcon: true },
  { screen: "illust", path: "/ai/illust", inputHeading: "イラストの題材を入力", button: "イラストを生成", label: IMAGE_LABEL, image: true, reducedMotion: "reduce", watchIcon: true },
  { screen: "kotoba", path: "/ai/kotoba", inputHeading: "言葉や状況を入力", button: "言い方を生成", label: TEXT_LABEL, reducedMotion: "no-preference" },
  { screen: "otayori", path: "/ai/otayori", inputHeading: "お便りの材料を入力", button: "お便りを生成", label: TEXT_LABEL, reducedMotion: "no-preference" },
  { screen: "denwa", path: "/ai/denwa", inputHeading: "電話の内容を入力", button: "電話の台本を生成", label: TEXT_LABEL, reducedMotion: "no-preference" },
  { screen: "hiyari", path: "/ai/hiyari", inputHeading: "ヒヤリハットの出来事を入力", button: "報告の下書きを生成", label: TEXT_LABEL, reducedMotion: "no-preference" },
  { screen: "asobi", path: "/ai/asobi", inputHeading: "遊びの条件を入力", button: "遊びの案を生成", label: TEXT_LABEL, reducedMotion: "no-preference" },
  { screen: "hattatsu", path: "/ai/hattatsu", inputHeading: "困っている場面を入力", button: "関わり方の案を生成", label: TEXT_LABEL, reducedMotion: "no-preference" },
  { screen: "ehon", path: "/ai/ehon", inputHeading: "絵本の条件を入力", button: "絵本を探す", label: TEXT_LABEL, reducedMotion: "no-preference" },
];

function trackRequests(page) {
  const open = new Map();
  const failed = [];
  page.on("request", (request) => open.set(request, `${request.method()} ${new URL(request.url()).pathname}`));
  page.on("requestfinished", (request) => open.delete(request));
  page.on("requestfailed", (request) => { failed.push(`${open.get(request) ?? request.url()}: ${request.failure()?.errorText ?? ""}`); open.delete(request); });
  return () => ({ pending: [...open.values()], failed: failed.slice(-5) });
}

async function generationState(page, requests) {
  const pageState = await page.evaluate(async () => {
    const runId = new URL(location.href).searchParams.get("runId");
    const run = runId === null ? null : await fetch(`/api/v1/ai-runs/${encodeURIComponent(runId)}`, { credentials: "same-origin" }).then(async (response) => ({ status: response.status, body: (await response.text()).slice(0, 400) }), (error) => String(error));
    const result = document.querySelector(".compose-layout__result");
    const pendingKeys = Object.keys(sessionStorage).filter((key) => key.includes("text-pending"));
    return { url: location.pathname + location.search, run, busy: result?.getAttribute("data-busy") ?? null, dialog: document.querySelector("dialog.compose-dialog[open]") !== null, pendingKeys, text: (result?.textContent ?? "").replace(/\s+/gu, " ").slice(0, 300) };
  });
  return { ...pageState, requests: requests() };
}

async function restingBox(page, locator, expect) {
  await settleMotion(page);
  const box = await locator.evaluate((element) => {
    const column = element.closest(".compose-layout__result");
    if (column === null) return null;
    const own = element.getBoundingClientRect();
    return { top: own.top - column.getBoundingClientRect().top, width: own.width, height: own.height };
  });
  expect(box !== null, "結果の欄（.compose-layout__result）の中にあるはず");
  return box;
}

const near = (left, right) => Math.abs(left - right) <= 0.5;

async function readPlaceholder(page, target, expect) {
  const placeholder = page.locator(".compose-layout__result[data-busy] > .generation-progress + .image-generation-placeholder");
  const box = await restingBox(page, placeholder, expect);
  const look = await placeholder.evaluate((element) => {
    const sweep = getComputedStyle(element, "::after");
    return { hidden: element.getAttribute("aria-hidden"), content: sweep.content, animation: sweep.animationName };
  });
  expect(box.width > 0 && near(box.width, box.height) && look.hidden === "true", `${target.screen}: 生成中は進み具合の下に、読み上げない正方形の仮の枠を出すはず: ${JSON.stringify({ box, look })}`);
  if (target.reducedMotion === "reduce") expect(look.content === "none", `${target.screen}: 視差効果を減らす設定では仮の枠を動かさないはず: ${JSON.stringify(look)}`);
  else expect(look.animation === "motion-shimmer", `${target.screen}: 仮の枠の上を光が流れるはず: ${JSON.stringify(look)}`);
  return box;
}

async function verifyPlaceholderSwap({ page, target, placeholder, step, expect }) {
  const frame = page.getByRole("region", { name: /の生成結果$/u }).locator(".image-generation-frame");
  const loaded = await frame.locator("img").evaluate(async (image) => {
    if (!image.complete) await new Promise((resolve) => { image.addEventListener("load", resolve, { once: true }); image.addEventListener("error", resolve, { once: true }); });
    return image.naturalWidth > 0;
  });
  expect(loaded, `${target.screen}: 完成した画像を読み込めるはず`);
  const swapped = await page.locator(".image-generation-frame.skeleton").waitFor({ state: "detached", timeout: 5_000 }).then(() => true, () => false);
  expect(swapped, `${target.screen}: 画像を読み込めたら仮の枠の光を外すはず`);
  expect(await page.locator(".image-generation-placeholder").count() === 0, `${target.screen}: 完成したら生成中の仮の枠は消えるはず`);
  const settled = await restingBox(page, frame, expect);
  expect(near(settled.width, placeholder.width) && near(settled.height, placeholder.height) && near(settled.top, placeholder.top),
    `${target.screen}: 完成した画像は仮の枠と同じ位置・同じ大きさで入れ替わるはず: ${JSON.stringify({ placeholder, settled })}`);
  await step(`${target.screen} › 完成 → 仮の枠と同じ位置・同じ ${Math.round(settled.width)}px 四方で画像に入れ替わる`, { screen: target.screen });
}

export default async function generationProgress({ page, run, step, login, signedInHome, seed, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic` か `launch --ai-env` で起動した run が必要");
  const user = await seed({ verified: true, garden: "生成中ひかり園", role: "owner" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();
  const requests = trackRequests(page);

  for (const target of SCREENS) {
    await page.emulateMedia({ reducedMotion: target.reducedMotion });
    await page.goto(target.path);
    await page.getByRole("heading", { name: target.inputHeading, exact: true }).waitFor();
    await COMPOSE_FILLS[target.screen](page);
    await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
    await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
    const generate = page.getByRole("button", { name: target.button, exact: true });
    await generate.waitFor();

    const acceptance = await holdAcceptance(page);
    await generate.click();
    const progress = page.locator(".compose-layout__result[data-busy] > .generation-progress:first-child");
    await progress.getByText(target.label, { exact: true }).waitFor({ timeout: 5_000 });
    const light = await progress.locator(".generation-progress__label").evaluate((element) => {
      const sweep = getComputedStyle(element, "::after");
      return { content: sweep.content, animation: sweep.animationName };
    });
    const placeholder = target.image ? await readPlaceholder(page, target, expect) : null;
    await progress.locator(".generation-progress__elapsed").getByText("1秒", { exact: true }).waitFor({ timeout: 3_000 });
    const reduced = target.reducedMotion === "reduce";
    if (target.watchIcon) await expectJellyReplays(expect, page, ".generation-progress__icon .jelly-icon", target.screen, !reduced);
    await step(`${reduced ? "reduced-motion の " : ""}${target.screen} › ボタン「${target.button}」→ 結果の欄の先頭に「${target.label}」と経過秒${target.image ? "と正方形の仮の枠" : ""}${reduced ? "（光も絵の動きもなし）" : ""}`, { screen: target.screen });
    expect((await acceptance.release()).status() === 202, `${target.screen}: 生成の受付は202のはず`);
    if (reduced) expect(light.content === "none", `${target.screen}: 視差効果を減らす設定では光を出さず、文字と秒だけにするはず: ${JSON.stringify(light)}`);
    else expect(light.animation === "motion-shimmer", `${target.screen}: 生成中の文字の上を光が流れるはず: ${JSON.stringify(light)}`);
    const finished = await progress.waitFor({ state: "detached", timeout: 60_000 }).then(() => true, () => false);
    expect(finished, `${target.screen}: 生成が終わったら進み具合は消えるはず: ${JSON.stringify(finished ? null : await generationState(page, requests))}`);
    if (placeholder !== null) await verifyPlaceholderSwap({ page, target, placeholder, step, expect });
    await acceptance.dispose();
  }
}
