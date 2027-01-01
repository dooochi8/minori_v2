import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";
import { settleMotion } from "./support/motion.mjs";

export const feature = "ai-compose";
export const screens = ["geki", "seisaku", "youroku", "nurie", "mail", "illust", "kotoba", "otayori", "denwa", "hiyari", "asobi", "hattatsu", "ehon"];

const FILLS = {
  ...COMPOSE_FILLS,
  mail: async (page) => {
    await page.getByRole("textbox", { name: /^受信したメール/u }).fill("来週の遠足の持ち物を教えてください。");
    await page.getByRole("textbox", { name: /^返信で伝える要点/u }).fill("水筒とお弁当を持ってきてください");
  },
};

const SCREENS = [
  { screen: "geki", confirmed: ["geki-confirmed-title"], path: "/ai/geki", inputHeading: "劇の条件を入力", firstField: "geki-grade", emptied: { label: /^物語のテーマ/u, id: "geki-theme" }, tooLong: "物語のテーマを1〜4096文字で入力してください。" },
  { screen: "seisaku", confirmed: ["seisaku-confirmed-title"], path: "/ai/seisaku", inputHeading: "製作の材料を入力", firstField: "seisaku-source-materials", emptied: { label: /^季節/u, id: "seisaku-season" }, tooLong: "季節は4096文字までです。" },
  { screen: "youroku", confirmed: ["youroku-generate-title", "youroku-unpublished-title"], path: "/ai/youroku", inputHeading: "指導要録の材料を入力", firstField: "youroku-grade", emptied: { label: /^今年のエピソード/u, id: "youroku-episode" }, tooLong: "今年のエピソードは4096文字までです。" },
  { screen: "nurie", confirmed: ["nurie-confirmed-title"], path: "/ai/nurie", inputHeading: "ぬりえの題材を入力", firstField: "nurie-theme", emptied: { label: /^テーマ/u, id: "nurie-theme" }, tooLong: "テーマは4096文字までです。" },
  { screen: "mail", confirmed: ["mail-unpublished-title"], path: "/ai/mail", inputHeading: "返信の材料を入力", firstField: "mail-original-email", emptied: { label: /^返信で伝える要点/u, id: "mail-reply-points" }, tooLong: "返信で伝える要点は4096文字までです。" },
  { screen: "illust", confirmed: ["illust-confirmed-title"], path: "/ai/illust", inputHeading: "イラストの題材を入力", firstField: "illust-content", emptied: { label: /^画風/u, id: "illust-style" }, tooLong: "画風は4096文字までです。" },
  { screen: "kotoba", confirmed: ["kotoba-confirmed-title"], path: "/ai/kotoba", inputHeading: "言葉や状況を入力", firstField: "kotoba-situation", emptied: { label: /^言いたくなった言葉や困っている状況/u, id: "kotoba-situation" }, tooLong: "言いたくなった言葉や困っている状況は4096文字までです。" },
  { screen: "otayori", confirmed: ["otayori-confirmed-title"], path: "/ai/otayori", inputHeading: "お便りの材料を入力", firstField: "otayori-letter-type", emptied: { label: /^伝えたいこと/u, id: "otayori-message" }, tooLong: "伝えたいことは4096文字までです。" },
  { screen: "denwa", confirmed: ["denwa-confirmed-title"], path: "/ai/denwa", inputHeading: "電話の内容を入力", firstField: "denwa-purpose", emptied: { label: /^伝える事実/u, id: "denwa-facts" }, tooLong: "伝える事実は4096文字までです。" },
  { screen: "hiyari", confirmed: ["hiyari-confirmed-title"], path: "/ai/hiyari", inputHeading: "ヒヤリハットの出来事を入力", firstField: "hiyari-occurred-at", emptied: { label: /^何が起きそうだったか/u, id: "hiyari-situation" }, tooLong: "何が起きそうだったか、そのときの状況は4096文字までです。" },
  { screen: "asobi", confirmed: ["asobi-confirmed-title"], path: "/ai/asobi", inputHeading: "遊びの条件を入力", firstField: "asobi-age", emptied: { label: /^場所/u, id: "asobi-place" }, tooLong: "場所は500文字までです。" },
  { screen: "hattatsu", confirmed: ["hattatsu-confirmed-title"], path: "/ai/hattatsu", inputHeading: "困っている場面を入力", firstField: "hattatsu-age", emptied: { label: /^困っている場面/u, id: "hattatsu-scene" }, tooLong: "困っている場面は4096文字までです。" },
  { screen: "ehon", confirmed: ["ehon-confirmed-title"], path: "/ai/ehon", inputHeading: "絵本の条件を入力", firstField: "ehon-looking-for", emptied: { label: /^どんな絵本を探しているか/u, id: "ehon-looking-for" }, tooLong: "どんな絵本を探しているかは4096文字までです。" },
];

function focused(page) {
  return page.evaluate(() => {
    const element = document.activeElement;
    return { id: element?.id ?? "", tag: element?.tagName ?? "", text: (element?.textContent ?? "").trim().slice(0, 40) };
  });
}

async function errorPlacement(page, { screen, id }) {
  await settleMotion(page);
  return page.evaluate(({ screen, id }) => {
    const card = document.querySelector(`section[aria-labelledby="${screen}-input-title"]`);
    const control = document.getElementById(id);
    const messages = [...card.querySelectorAll('[role="alert"]')];
    const box = control.getBoundingClientRect();
    const messageBox = messages[0]?.getBoundingClientRect() ?? null;
    const navigation = document.querySelector(".bottom-navigation")?.getBoundingClientRect();
    const visibleBottom = navigation !== undefined && navigation.height > 0 ? navigation.top : innerHeight;
    return {
      messages: messages.length,
      gap: messageBox === null ? null : Math.round(messageBox.top - box.bottom),
      controlTop: Math.round(box.top),
      messageBottom: messageBox === null ? null : Math.round(messageBox.bottom),
      visibleBottom: Math.round(visibleBottom),
      invalid: [...card.querySelectorAll('[aria-invalid="true"]')].map((element) => element.id),
      described: messages[0]?.id ? (control.getAttribute("aria-describedby") ?? "").split(" ").includes(messages[0].id) : false,
    };
  }, { screen, id });
}

const MESSAGE_GAP_MAX = 16;

function placementProblems(placed, id) {
  if (placed.messages !== 1) return [`入力のカードの誤りの文が${placed.messages}つある`];
  return [
    ...(placed.gap >= 0 && placed.gap <= MESSAGE_GAP_MAX ? [] : [`欄の下端から文までが ${placed.gap}px（0〜${MESSAGE_GAP_MAX}px のはず）`]),
    ...(placed.controlTop >= 0 && placed.messageBottom <= placed.visibleBottom ? [] : [`欄（上端 ${placed.controlTop}px）と文（下端 ${placed.messageBottom}px）が、見える範囲（0〜${placed.visibleBottom}px）に同時に入っていない`]),
    ...(placed.invalid.length === 1 && placed.invalid[0] === id ? [] : [`aria-invalid が付いた欄が [${placed.invalid.join(", ")}]`]),
    ...(placed.described ? [] : ["aria-describedby が文を指していない"]),
  ];
}

async function pressButton(scope, name) {
  const button = scope.getByRole("button", { name, exact: true });
  await button.focus();
  await button.press("Enter");
}

const LAYOUTS = [
  { width: 320, height: 640 },
  { width: 320, height: 640, stretched: 400 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
];

function controlsIn(page, screen) {
  return page.locator(`section[aria-labelledby="${screen}-input-title"] [data-compose-field] :is(input, select, textarea)`);
}

function fieldHeights(page, screen) {
  return controlsIn(page, screen)
    .evaluateAll((elements) => Object.fromEntries(elements.map((element) => [element.id, Math.round(element.getBoundingClientRect().height)])));
}

function cardControls(page, screen) {
  return controlsIn(page, screen).evaluateAll((elements) => elements.map((element) => ({
    id: element.id,
    tag: element.tagName,
    required: element.required,
    value: element.value,
    another: element instanceof HTMLSelectElement
      ? [...element.options].map(({ value }) => value).find((value) => value !== "" && value !== element.value)
      : `${element.value}。`,
  })));
}

function put(page, { id, tag }, value) {
  const control = page.locator(`#${id}`);
  return tag === "SELECT" ? control.selectOption(value) : control.fill(value);
}

async function requiredControls(page, screen) {
  return (await cardControls(page, screen)).filter(({ required }) => required);
}

async function lostWhileEditingOthers(page, { screen, emptied }) {
  const others = (await cardControls(page, screen)).filter(({ id }) => id !== emptied.id);
  const problems = [];
  for (const other of others) {
    await page.locator(`#${other.id}`).focus();
    await put(page, other, other.another);
    const { messages, invalid } = await errorPlacement(page, { screen, id: emptied.id });
    const { id: focus } = await focused(page);
    if (messages !== 1 || invalid.join() !== emptied.id) problems.push(`${screen}: 空の #${emptied.id} を直していないのに、#${other.id} を変えると誤りの文が${messages}つ、aria-invalid が [${invalid.join(", ")}] になる`);
    if (focus !== other.id) problems.push(`${screen}: #${other.id} を変えているあいだに、フォーカスが #${focus} へ移る`);
    await put(page, other, other.value);
  }
  return { others: others.length, problems };
}

async function errorOrder(page, { screen }) {
  await FILLS[screen](page);
  const required = await requiredControls(page, screen);
  for (const control of [...required].reverse()) await put(page, control, "");
  const told = [];
  for (const _ of required) {
    await pressButton(page, "確認へ進む");
    const { id } = await focused(page);
    told.push(id);
    const control = required.find((field) => field.id === id);
    if (control === undefined) break;
    await put(page, control, control.value);
  }
  return { told, expected: required.map(({ id }) => id) };
}

async function layoutProblems(page, { screen }, { width, height, stretched = null }) {
  const problems = [];
  const where = `${screen}（${width}×${height}${stretched === null ? "" : `、欄の高さ ${stretched}px`}）`;
  await page.setViewportSize({ width, height });
  const fields = (await requiredControls(page, screen)).filter(({ tag }) => stretched === null || tag === "TEXTAREA");
  for (const field of fields) {
    const { id } = field;
    await FILLS[screen](page);
    const control = page.locator(`#${id}`);
    await put(page, field, "");
    if (stretched !== null) await control.evaluate((element, size) => { element.style.height = `${size}px`; }, stretched);
    await settleMotion(page);
    const before = await fieldHeights(page, screen);
    await pressButton(page, "確認へ進む");
    await page.locator(`#${id}-error`).waitFor();
    problems.push(...placementProblems(await errorPlacement(page, { screen, id }), id).map((problem) => `${where}: 空の #${id}：${problem}`));
    const after = await fieldHeights(page, screen);
    const resized = Object.keys(before).filter((name) => before[name] !== after[name]).map((name) => `#${name} ${before[name]}→${after[name]}px`);
    if (resized.length > 0) problems.push(`${where}: #${id} の文が出ると欄の高さが変わる: ${resized.join("、")}`);
    await control.evaluate((element) => { element.style.height = ""; });
  }
  return { fields: fields.length, problems };
}

export default async function aiComposeCheckFocus({ page, step, login, signedInHome, account, options, expect }) {
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const wrong = [];
  const check = (condition, message) => { if (!condition) wrong.push(message); };
  for (const target of SCREENS) {
    await page.goto(target.path);
    await page.getByRole("heading", { name: target.inputHeading, exact: true }).waitFor();
    await FILLS[target.screen](page);

    await page.getByRole("textbox", { name: target.emptied.label }).fill("");
    await pressButton(page, "確認へ進む");
    await page.getByRole("alert").filter({ hasText: /入力|選んで/u }).first().waitFor();
    const onError = await focused(page);
    check(onError.id === target.emptied.id, `${target.screen}: 足りない欄で確認へ進むと #${target.emptied.id} にフォーカスが移るはず（今は ${JSON.stringify(onError)}）`);
    const onEmpty = await errorPlacement(page, { screen: target.screen, id: target.emptied.id });
    for (const problem of placementProblems(onEmpty, target.emptied.id)) check(false, `${target.screen}: 空の #${target.emptied.id}：${problem}`);
    await step(`${target.screen} › 「${target.emptied.id}」を空にして Enter で「確認へ進む」→ フォーカスは #${onError.id || onError.tag}、文は欄の ${onEmpty.gap}px 下（画面の ${onEmpty.controlTop}〜${onEmpty.messageBottom}px、見える範囲は ${onEmpty.visibleBottom}px まで）`, { screen: target.screen });

    const kept = await lostWhileEditingOthers(page, target);
    expect(kept.others > 0, `${target.screen}: #${target.emptied.id} のほかに変える欄が見つからない`);
    wrong.push(...kept.problems);
    await step(`${target.screen} › 「${target.emptied.id}」は空のまま、ほかの欄を1つずつ変える（${kept.others} 欄）→ ${kept.problems.length === 0 ? "誤りの文は残り、フォーカスは変えている欄のまま" : `${kept.problems.length}件の食い違い`}`, { screen: target.screen });

    const limited = page.getByRole("textbox", { name: target.emptied.label });
    const limit = Number(/(\d+)文字/u.exec(target.tooLong)[1]);
    const excessive = "👍".repeat(limit + 1);
    await limited.fill(excessive);
    await pressButton(page, "確認へ進む");
    const tooLong = page.locator(`section[aria-labelledby="${target.screen}-input-title"]`).getByRole("alert");
    await tooLong.waitFor();
    const message = await tooLong.textContent();
    const onTooLong = await focused(page);
    check(message === target.tooLong, `${target.screen}: ${limit + 1}文字で確認へ進むと「${target.tooLong}」と出るはず（今は「${message}」）`);
    check(onTooLong.id === target.emptied.id, `${target.screen}: 長すぎる欄 #${target.emptied.id} にフォーカスが移るはず（今は ${JSON.stringify(onTooLong)}）`);
    check(await limited.inputValue() === excessive, `${target.screen}: 長すぎた入力が残るはず`);
    const placedTooLong = await errorPlacement(page, { screen: target.screen, id: target.emptied.id });
    for (const problem of placementProblems(placedTooLong, target.emptied.id)) check(false, `${target.screen}: 長すぎる #${target.emptied.id}：${problem}`);
    await step(`${target.screen} › 「${target.emptied.id}」を${limit + 1}文字にして Enter で「確認へ進む」→「${message}」、フォーカスは #${onTooLong.id || onTooLong.tag}、文は欄の ${placedTooLong.gap}px 下`, { screen: target.screen });

    await FILLS[target.screen](page);
    check(await tooLong.count() === 0, `${target.screen}: 直すと誤りの文が消えるはず`);
    check(await page.locator(`section[aria-labelledby="${target.screen}-input-title"] [aria-invalid="true"]`).count() === 0, `${target.screen}: 直すと aria-invalid が外れるはず`);
    await pressButton(page, "確認へ進む");
    const privacyTitle = page.locator(`#${target.screen}-privacy-title`);
    await privacyTitle.waitFor();
    const onPrivacy = await focused(page);
    check(onPrivacy.id === `${target.screen}-privacy-title`, `${target.screen}: 確認へ進むと「個人情報の確認」の見出しにフォーカスが移るはず（今は ${JSON.stringify(onPrivacy)}）`);
    await step(`${target.screen} › Enter で「確認へ進む」→ フォーカスは「${onPrivacy.text}」（#${onPrivacy.id || onPrivacy.tag}）`, { screen: target.screen });

    const privacyCard = page.locator(`section[aria-labelledby="${target.screen}-privacy-title"]`);
    await page.keyboard.press("Tab");
    const nextAfterTitle = await focused(page);
    check(nextAfterTitle.text === "確認して続ける", `${target.screen}: 見出しの次の Tab は「確認して続ける」のはず（今は ${JSON.stringify(nextAfterTitle)}）`);

    await pressButton(privacyCard, "入力に戻る");
    await privacyCard.waitFor({ state: "detached" });
    const onBack = await focused(page);
    check(onBack.id === target.firstField, `${target.screen}: 入力に戻ると最初の入力欄 #${target.firstField} にフォーカスが移るはず（今は ${JSON.stringify(onBack)}）`);
    await step(`${target.screen} › 「入力に戻る」→ フォーカスは #${onBack.id || onBack.tag}`, { screen: target.screen });

    await pressButton(page, "確認へ進む");
    await privacyTitle.waitFor();
    await pressButton(privacyCard, "確認して続ける");
    await privacyCard.waitFor({ state: "detached" });
    const onConfirmed = await focused(page);
    const expectedConfirmed = target.confirmed.length === 1 ? target.confirmed[0]
      : await page.locator("#youroku-unpublished-title").count() === 1 ? "youroku-unpublished-title" : "youroku-generate-title";
    check(onConfirmed.id === expectedConfirmed, `${target.screen}: 確認して続けると次の段の見出し #${expectedConfirmed}にフォーカスが移るはず（今は ${JSON.stringify(onConfirmed)}）`);
    await step(`${target.screen} › 「確認して続ける」→ フォーカスは「${onConfirmed.text}」（#${onConfirmed.id || onConfirmed.tag}）`, { screen: target.screen });
  }

  for (const target of SCREENS) {
    await page.goto(target.path);
    await page.getByRole("heading", { name: target.inputHeading, exact: true }).waitFor();
    const order = await errorOrder(page, target);
    check(order.told.join() === order.expected.join(), `${target.screen}: 必須の欄が全部空のとき、${order.expected.join(" → ")} の順に伝えるはず（今は ${order.told.join(" → ")}）`);
    await FILLS[target.screen](page);
    await pressButton(page, "確認へ進む");
    const privacyCard = page.locator(`section[aria-labelledby="${target.screen}-privacy-title"]`);
    await privacyCard.waitFor();
    await step(`${target.screen} › 必須の欄を全部空にして1つずつ直す → ${order.told.map((id) => `#${id}`).join(" → ")} の順に伝え、全部直すと個人情報の確認へ進む`, { screen: target.screen });
    await pressButton(privacyCard, "入力に戻る");
    await privacyCard.waitFor({ state: "detached" });
    let tried = 0;
    for (const layout of LAYOUTS) {
      const { fields, problems } = await layoutProblems(page, target, layout);
      tried += fields;
      wrong.push(...problems);
    }
    check(tried > 0, `${target.screen}: 必須の欄が見つからない`);
    await step(`${target.screen} › 必須の欄を1つずつ空にして「確認へ進む」（幅 320・768・1280 と、幅 320 で欄を 400px に伸ばしたとき、のべ ${tried} 回）→ 欄と文が同時に見え、ほかの欄の高さは変わらない`, { screen: target.screen });
  }
  expect(wrong.length === 0, `フォーカスの移り先か、誤りの文の置き場所・消え方・順番が違う:\n${wrong.join("\n")}`);
}
