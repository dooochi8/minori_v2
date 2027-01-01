import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";

export const feature = "ai-compose";
export const screens = ["geki", "seisaku", "youroku", "kotoba", "otayori", "denwa", "hiyari", "asobi", "hattatsu", "ehon"];

const REJECTED_HEADING = "生成の依頼は受け付けられませんでした";

const screensUnderTest = [
  {
    screen: "geki", path: "/ai/geki", inputHeading: "劇の条件を入力", button: "劇脚本を生成",
    fill: COMPOSE_FILLS.geki,
    kept: { label: /^物語のテーマ/u, value: "みんなで大きなかぶを抜く" },
  },
  {
    screen: "seisaku", path: "/ai/seisaku", inputHeading: "製作の材料を入力", button: "製作レシピを生成",
    fill: COMPOSE_FILLS.seisaku,
    kept: { label: /^素材/u, value: "落ち葉、画用紙、のり" },
  },
  {
    screen: "youroku", path: "/ai/youroku", inputHeading: "指導要録の材料を入力", button: "指導要録を生成",
    fill: COMPOSE_FILLS.youroku,
    kept: { label: /^今年のエピソード/u, value: "積み木で長い道を作り、隣の友達に通してよいと声をかけた。" },
  },
  {
    screen: "kotoba", path: "/ai/kotoba", inputHeading: "言葉や状況を入力", button: "言い方を生成",
    fill: COMPOSE_FILLS.kotoba,
    kept: { label: /^言いたくなった言葉や困っている状況/u, value: "早く靴をはいて！" },
  },
  {
    screen: "otayori", path: "/ai/otayori", inputHeading: "お便りの材料を入力", button: "お便りを生成",
    fill: COMPOSE_FILLS.otayori,
    kept: { label: /^伝えたいこと/u, value: "秋の遠足でどんぐり拾いをする。雨の日は次の日に延ばす。" },
  },
  {
    screen: "denwa", path: "/ai/denwa", inputHeading: "電話の内容を入力", button: "電話の台本を生成",
    fill: COMPOSE_FILLS.denwa,
    kept: { label: /^伝える事実/u, value: "10時半ごろ、園庭で走っていて転んだ。右ひざをすりむいた。水で洗って、ばんそうこうを貼った。" },
  },
  {
    screen: "hiyari", path: "/ai/hiyari", inputHeading: "ヒヤリハットの出来事を入力", button: "報告の下書きを生成",
    fill: COMPOSE_FILLS.hiyari,
    kept: { label: /^何が起きそうだったか/u, value: "ブランコをこいでいる子どもの前を、ボールを追いかけた別の子どもが横切り、ぶつかりそうになった。" },
  },
  {
    screen: "asobi", path: "/ai/asobi", inputHeading: "遊びの条件を入力", button: "遊びの案を生成",
    fill: COMPOSE_FILLS.asobi,
    kept: { label: /^ねらいや今の様子/u, value: "雨で外に出られず、体を動かして発散したい" },
  },
  {
    screen: "hattatsu", path: "/ai/hattatsu", inputHeading: "困っている場面を入力", button: "関わり方の案を生成", confirmsEverySend: true,
    fill: COMPOSE_FILLS.hattatsu,
    kept: { label: /^困っている場面/u, value: "片づけの時間になると、床に寝ころんで泣き、20分くらい動けなくなる。" },
  },
  {
    screen: "ehon", path: "/ai/ehon", inputHeading: "絵本の条件を入力", button: "絵本を探す", regenerate: "絵本をもう一度探す",
    fill: COMPOSE_FILLS.ehon,
    kept: { label: /^どんな絵本を探しているか/u, value: "雨の日が楽しみになる絵本" },
  },
];

export default async function aiTextGenerateRejected({ page, run, step, login, signedInHome, seed, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic` か `launch --ai-env` で起動した run が必要");
  const user = await seed({ verified: true, garden: "受付拒否つくし園", role: "owner" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const attempts = { posts: [], reject: true };
  await page.route(/\/api\/v1\/(organizations\/[^/]+\/ai-runs|ai-runs\/[^/]+\/regenerations)$/u, (route) => {
    if (route.request().method() !== "POST") return route.continue();
    attempts.posts.push(attempts.reject ? "rejected" : "accepted");
    if (!attempts.reject) return route.continue();
    return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ code: "INVALID_FEATURE_INPUT", message: "検証用の受付拒否" }) });
  });

  const heading = page.getByRole("heading", { name: REJECTED_HEADING, exact: true });
  async function expectRejected(target, button) {
    await heading.waitFor({ timeout: 30_000 });
    const notice = page.getByRole("alert").filter({ has: heading });
    const text = await notice.textContent() ?? "";
    expect(text.includes("生成していません") && text.includes("もう一度生成") && !/実行結果を取得できませんでした|二重/u.test(text), `${target.screen}: 受付拒否は閲覧の失敗や受付不明と別の文言のはず: ${text}`);
    expect(await notice.evaluate((element) => element === document.activeElement), `${target.screen}: 受付拒否の通知へフォーカスが移るはず`);
    const box = await notice.boundingBox();
    const viewport = page.viewportSize();
    expect(box !== null && viewport !== null && box.y >= 0 && box.y + Math.min(box.height, 120) <= viewport.height, `${target.screen}: 受付拒否の通知は画面内に見えるはず: ${JSON.stringify({ box, viewport })}`);
    expect(await page.getByRole("textbox", { name: target.kept.label }).inputValue() === target.kept.value, `${target.screen}: 受付されなかったあとも入力は残るはず`);
    if (target.confirmsEverySend) expect(await button.isDisabled(), `${target.screen}: 送り直す前に、もう一度確認が要るはず`);
    await readyToSendAgain(target);
    expect(await button.isEnabled(), `${target.screen}: 受付されなかったあとは、もう一度生成できるはず`);
  }
  async function confirm() {
    await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
    await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  }
  async function readyToSendAgain(target) {
    if (target.confirmsEverySend) await confirm();
  }

  for (const target of screensUnderTest) {
    attempts.posts = []; attempts.reject = true;
    await page.goto(target.path);
    await page.getByRole("heading", { name: target.inputHeading, exact: true }).waitFor();
    await target.fill(page);
    await confirm();
    const generate = page.getByRole("button", { name: target.button, exact: true });
    await generate.waitFor();
    await generate.click();
    await expectRejected(target, generate);
    expect(new URL(page.url()).searchParams.get("runId") === null, `${target.screen}: 受付されなかった生成は runId を持たないはず`);
    await step(`${target.screen} › 生成のPOSTが400 → 受付されなかった通知が画面内に出て、入力を保ったまま生成ボタンが押せる`, { screen: target.screen });

    attempts.reject = false;
    await generate.click();
    await page.waitForURL((url) => url.searchParams.has("runId"), { timeout: 30_000 });
    await heading.waitFor({ state: "detached", timeout: 30_000 });
    const runId = new URL(page.url()).searchParams.get("runId");
    await step(`${target.screen} › もう一度「${target.button}」→ 受付されて実行結果へ進む`, { screen: target.screen });

    const regenerate = page.getByRole("button", { name: target.regenerate ?? target.button.replace(/生成$/u, "再生成"), exact: true });
    await readyToSendAgain(target);
    await regenerate.and(page.locator(":enabled")).waitFor({ timeout: 60_000 });
    attempts.reject = true;
    await regenerate.click();
    await expectRejected(target, regenerate);
    expect(new URL(page.url()).searchParams.get("runId") === runId, `${target.screen}: 再生成が受付されなかったときは前の結果のままのはず`);
    expect(attempts.posts.join(",") === "rejected,accepted,rejected", `${target.screen}: 生成のPOSTは各1回のはず: ${attempts.posts}`);
    await step(`${target.screen} › 再生成のPOSTが400 → 前の結果を保ったまま通知が出て、再生成ボタンが押せる`, { screen: target.screen });
  }
}
