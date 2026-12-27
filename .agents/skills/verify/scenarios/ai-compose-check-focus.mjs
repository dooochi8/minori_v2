import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";

export const feature = "ai-compose";
export const screens = ["geki", "seisaku", "youroku", "nurie", "mail", "illust"];

const FILLS = {
  ...COMPOSE_FILLS,
  mail: async (page) => {
    await page.getByRole("textbox", { name: /^受信したメール/u }).fill("来週の遠足の持ち物を教えてください。");
    await page.getByRole("textbox", { name: /^返信で伝える要点/u }).fill("水筒とお弁当を持ってきてください");
  },
};

const SCREENS = [
  { screen: "geki", confirmed: ["geki-confirmed-title"], path: "/ai/geki", inputHeading: "劇の条件を入力", firstField: "geki-grade", emptied: { label: /^物語のテーマ/u, id: "geki-theme" } },
  { screen: "seisaku", confirmed: ["seisaku-confirmed-title"], path: "/ai/seisaku", inputHeading: "製作の材料を入力", firstField: "seisaku-source-materials", emptied: { label: /^季節/u, id: "seisaku-season" } },
  { screen: "youroku", confirmed: ["youroku-generate-title", "youroku-unpublished-title"], path: "/ai/youroku", inputHeading: "指導要録の材料を入力", firstField: "youroku-grade", emptied: { label: /^今年のエピソード/u, id: "youroku-episode" } },
  { screen: "nurie", confirmed: ["nurie-confirmed-title"], path: "/ai/nurie", inputHeading: "ぬりえの題材を入力", firstField: "nurie-theme", emptied: { label: /^テーマ/u, id: "nurie-theme" } },
  { screen: "mail", confirmed: ["mail-unpublished-title"], path: "/ai/mail", inputHeading: "返信の材料を入力", firstField: "mail-original-email", emptied: { label: /^返信で伝える要点/u, id: "mail-reply-points" } },
  { screen: "illust", confirmed: ["illust-confirmed-title"], path: "/ai/illust", inputHeading: "イラストの題材を入力", firstField: "illust-content", emptied: { label: /^画風/u, id: "illust-style" } },
];

function focused(page) {
  return page.evaluate(() => {
    const element = document.activeElement;
    return { id: element?.id ?? "", tag: element?.tagName ?? "", text: (element?.textContent ?? "").trim().slice(0, 40) };
  });
}

async function pressButton(scope, name) {
  const button = scope.getByRole("button", { name, exact: true });
  await button.focus();
  await button.press("Enter");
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
    await step(`${target.screen} › 「${target.emptied.id}」を空にして Enter で「確認へ進む」→ フォーカスは #${onError.id || onError.tag}`, { screen: target.screen });

    await FILLS[target.screen](page);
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
  expect(wrong.length === 0, `フォーカスの移り先が違う:\n${wrong.join("\n")}`);
}
