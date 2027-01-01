import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";
import { settleMotion } from "./support/motion.mjs";
import { composeColumns } from "./support/compose-layout.mjs";

export const feature = "ai-compose";
export const screens = ["mail", "seisaku", "youroku", "kotoba", "otayori", "denwa", "hiyari", "asobi", "hattatsu", "ehon"];

const WIDTHS = Object.freeze([1280, 390, 320]);
const MIN_GAP = 6;
const CARD_ACTION_GAP = 12;
const SINGLE_LINE_MAX_HEIGHT = 64;
const ACTIONS = Object.freeze(["版を保存", "コピー", "園内に共有", "管理者に共有"]);
const ADMINISTRATORS_ONLY_ACTIONS = Object.freeze(["版を保存", "コピー", "管理者に共有"]);

const ENTRIES = Object.freeze([
  {
    screen: "mail",
    path: "/ai/mail",
    card: "返信文面の生成",
    generate: "返信文面を生成",
    fields: ["件名", "本文"],
    singleLine: ["件名"],
    async fill(page) {
      await page.getByLabel("受信したメール").fill("園庭開放は中止です。振替日は未定です。");
      await page.getByLabel("返信で伝える要点").fill("了解した。振替日が決まってから案内する。");
    },
  },
  {
    screen: "seisaku",
    path: "/ai/seisaku",
    card: "製作レシピの生成",
    generate: "製作レシピを生成",
    fields: ["タイトル", "材料", "準備", "手順", "時間", "ねらい", "安全注意", "遊び方", "アレンジ"],
    singleLine: ["タイトル", "時間"],
    async fill(page) {
      await page.getByRole("textbox", { name: /^素材/u }).fill("落ち葉、画用紙、のり");
      await page.getByRole("textbox", { name: /^対象年齢/u }).fill("3〜4歳");
      await page.getByRole("textbox", { name: /^季節/u }).fill("秋");
    },
  },
  {
    screen: "youroku",
    path: "/ai/youroku",
    card: "指導要録の生成",
    generate: "指導要録を生成",
    fields: ["文案", "注意点", "修正候補"],
    singleLine: [],
    async fill(page) {
      await page.getByRole("combobox", { name: /^学年/u }).selectOption("年長");
      await page.getByRole("textbox", { name: /^今年のエピソード/u }).fill("積み木で長い道を作り、隣の友達に通してよいと声をかけた。");
      await page.getByRole("textbox", { name: /^前年度記録/u }).fill("去年は積み木を一人で積んで崩していた。");
    },
  },
  {
    screen: "kotoba",
    path: "/ai/kotoba",
    card: "言い方の生成",
    generate: "言い方を生成",
    fields: ["短く伝える言い方", "気持ちを受け止めて選んでもらう言い方", "楽しく誘う言い方", "声をかけるときのポイント"],
    singleLine: [],
    fill: COMPOSE_FILLS.kotoba,
  },
  {
    screen: "otayori",
    path: "/ai/otayori",
    card: "お便りの生成",
    generate: "お便りを生成",
    fields: ["題名", "本文", "日時・場所・持ち物のまとめ", "出す前に確かめること"],
    singleLine: ["題名"],
    fill: COMPOSE_FILLS.otayori,
  },
  {
    screen: "denwa",
    path: "/ai/denwa",
    card: "電話の台本の生成",
    generate: "電話の台本を生成",
    fields: ["最初のひとこと", "話す順の台本", "聞かれそうなことと答え方", "その場で約束せず持ち帰ること"],
    singleLine: [],
    fill: COMPOSE_FILLS.denwa,
  },
  {
    screen: "hiyari",
    path: "/ai/hiyari",
    card: "報告の下書きの生成",
    generate: "報告の下書きを生成",
    fields: ["概要", "経緯", "考えられる原因：環境", "考えられる原因：人の動き", "考えられる原因：手順", "再発を防ぐ手立て", "報告の前に確かめること"],
    singleLine: [],
    fill: COMPOSE_FILLS.hiyari,
  },
  {
    screen: "asobi",
    path: "/ai/asobi",
    card: "遊びの案の生成",
    generate: "遊びの案を生成",
    fields: ["定番の遊び", "ひと工夫した遊び", "準備なしですぐできる遊び", "安全の注意"],
    singleLine: [],
    fill: COMPOSE_FILLS.asobi,
  },
  {
    screen: "hattatsu",
    path: "/ai/hattatsu",
    card: "関わり方の案の生成",
    generate: "関わり方の案を生成",
    fields: ["考えられる背景", "関わり方の案", "環境の工夫", "記録しておくとよいこと"],
    singleLine: [],
    actions: ADMINISTRATORS_ONLY_ACTIONS,
    fill: COMPOSE_FILLS.hattatsu,
  },
  {
    screen: "ehon",
    path: "/ai/ehon",
    card: "絵本を探す",
    generate: "絵本を探す",
    fields: [],
    singleLine: [],
    fill: COMPOSE_FILLS.ehon,
  },
]);

function frame(locator) {
  return locator.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, height: rect.height, paddingLeft: style.paddingLeft, fontSize: style.fontSize };
  });
}

function flowGap(previous, next) {
  const sameRow = previous.top < next.bottom && next.top < previous.bottom;
  return sameRow ? next.left - previous.right : next.top - previous.bottom;
}

function gapBetween(a, b) {
  return Math.max(b.top - a.bottom, a.top - b.bottom, b.left - a.right, a.left - b.right);
}

async function layoutProblems(name, entry, editor, card) {
  const problems = [];
  await settleMotion(editor.page());
  const [editorBox, cardBox] = await Promise.all([frame(editor), frame(card)]);
  const sideBySide = await composeColumns(editor.page()) === "two";
  if (sideBySide) {
    if (editorBox.left < cardBox.right) problems.push(`${name}: 広い画面なのに下書きカード（${Math.round(editorBox.left)}px〜）が「${entry.card}」（〜${Math.round(cardBox.right)}px）の右の列にない`);
    const [editorWidth, cardWidth] = [editorBox.right - editorBox.left, cardBox.right - cardBox.left];
    if (Math.abs(editorWidth - cardWidth) > 1) problems.push(`${name}: 右の列の下書きカードの幅 ${Math.round(editorWidth)}px が左の列の「${entry.card}」${Math.round(cardWidth)}px と揃わない`);
  } else if (Math.abs(editorBox.left - cardBox.left) > 1 || Math.abs(editorBox.right - cardBox.right) > 1) {
    problems.push(`${name}: 下書きカードの左右（${Math.round(editorBox.left)}〜${Math.round(editorBox.right)}px）が「${entry.card}」（${Math.round(cardBox.left)}〜${Math.round(cardBox.right)}px）と揃わない`);
  }
  if (editorBox.paddingLeft !== cardBox.paddingLeft) problems.push(`${name}: 下書きカードの余白 ${editorBox.paddingLeft} が「${entry.card}」の ${cardBox.paddingLeft} と違う`);
  const [editorHeading, cardHeading] = await Promise.all([
    frame(editor.getByRole("heading", { level: 2, name: "下書き", exact: true })),
    frame(card.getByRole("heading", { level: 2, name: entry.card, exact: true })),
  ]);
  if (editorHeading.fontSize !== cardHeading.fontSize) problems.push(`${name}: 見出し「下書き」の大きさ ${editorHeading.fontSize} が「${entry.card}」の ${cardHeading.fontSize} と違う`);
  for (const field of entry.fields) {
    const [control, copy] = await Promise.all([
      frame(editor.getByRole("textbox", { name: field, exact: true })),
      frame(editor.getByRole("button", { name: `${field}をコピー`, exact: true })),
    ]);
    const gap = gapBetween(control, copy);
    if (gap < MIN_GAP) problems.push(`${name}: 「${field}をコピー」と入力欄の間隔が ${Math.round(gap)}px（${MIN_GAP}px以上のはず）`);
    if (entry.singleLine.includes(field) && control.height > SINGLE_LINE_MAX_HEIGHT) problems.push(`${name}: ${field}欄の高さが ${Math.round(control.height)}px（1行の欄として${SINGLE_LINE_MAX_HEIGHT}px以下のはず）`);
  }
  const actionNames = entry.actions ?? ACTIONS;
  const actions = await Promise.all(actionNames.map((action) => frame(editor.getByRole("button", { name: action, exact: true }))));
  for (let index = 1; index < actions.length; index += 1) {
    const gap = flowGap(actions[index - 1], actions[index]);
    if (Math.abs(gap - CARD_ACTION_GAP) > 1) problems.push(`${name}: 「${actionNames[index - 1]}」と「${actionNames[index]}」の間隔が ${Math.round(gap)}px（ほかのカードのボタン列と同じ${CARD_ACTION_GAP}pxのはず）`);
  }
  return { problems, width: Math.round(editorBox.right - editorBox.left), cardWidth: Math.round(cardBox.right - cardBox.left) };
}

export default async function aiDraftEditorLayout({ page, run, step, login, signedInHome, seed, expect, expectNoProblems }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const user = await seed({ verified: true, garden: "検証わかば園", role: "owner" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const editor = page.getByRole("region", { name: "下書きの編集と保存" });
  for (const entry of ENTRIES) {
    await page.setViewportSize({ width: WIDTHS[0], height: 900 });
    await page.goto(entry.path);
    await entry.fill(page);
    await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
    await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
    const acceptance = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/ai-runs") && response.request().method() === "POST");
    await page.getByRole("button", { name: entry.generate, exact: true }).click();
    expect((await acceptance).status() === 202, `${entry.screen}: 生成の受付は202のはず`);
    await editor.getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 60_000 });
    if (await editor.getByRole("alert").count() > 0) expect(false, `${entry.screen}: 下書きエディタにエラーが出ている: ${await editor.textContent()}`);
    const editorText = await editor.textContent();
    expect(await editor.getByText(/^下書き 改訂 \d+・保存した版 \d+\/20$/u).count() === 1, `${entry.screen}: 下書きの版の表示が「下書き 改訂 N・保存した版 N/20」になっていない: ${editorText}`);
    expect(!/revision/iu.test(editorText), `${entry.screen}: 下書きエディタに英語の revision が出ている`);
    const card = page.getByRole("region", { name: entry.card, exact: true });

    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => document.fonts.ready);
      const measured = await layoutProblems(`幅${width} ${entry.screen}`, entry, editor, card);
      expectNoProblems("下書きカードのレイアウト", measured.problems);
      await editor.getByRole("heading", { level: 2, name: "下書き", exact: true }).evaluate((element) => element.scrollIntoView({ block: "center" }));
      await step(`幅 ${width}px：${entry.screen} › 生成後の下書きカード（幅 ${measured.width}px、「${entry.card}」${measured.cardWidth}px）`, { screen: entry.screen, fullPage: false });
      const saveVersion = editor.getByRole("button", { name: "版を保存", exact: true });
      await saveVersion.waitFor();
      await saveVersion.evaluate((element) => element.scrollIntoView({ block: "center" }));
      await step(`幅 ${width}px：${entry.screen} › 下書きカードのボタン列`, { screen: entry.screen, fullPage: false });
    }

    for (const field of entry.singleLine) {
      const control = editor.getByRole("textbox", { name: field, exact: true });
      await control.fill(`${await control.inputValue()}（${"長い文字列が続く".repeat(6)}）\n2行目`);
      const hidden = await control.evaluate((element) => element.scrollHeight - element.clientHeight);
      expectNoProblems("下書きカードのレイアウト", hidden <= 1 ? [] : [`幅${WIDTHS.at(-1)} ${entry.screen}: 長い${field}の ${hidden}px が欄に隠れる（内容に合わせて伸びるはず）`]);
      await control.evaluate((element) => element.scrollIntoView({ block: "center" }));
      await step(`幅 ${WIDTHS.at(-1)}px：${entry.screen} › 長い${field}は欄が伸びて全文が見える`, { screen: entry.screen, fullPage: false });
    }
    await editor.getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 30_000 });
  }
}
