import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";

export const feature = "ai-compose";
export const screens = ["geki", "seisaku", "youroku", "nurie", "illust", "kotoba", "otayori", "denwa", "hiyari", "asobi", "hattatsu", "ehon"];

const SCREENS = [
  {
    screen: "geki",
    path: "/ai/geki",
    inputHeading: "劇の条件を入力",
    field: /^配役の希望/u,
    value: "たろうくんをうさぎ役にしたい",
    kinds: ["名前"],
    shown: ["名前らしい文字があります（●●●くん）"],
    raw: ["たろう"],
  },
  {
    screen: "seisaku",
    path: "/ai/seisaku",
    inputHeading: "製作の材料を入力",
    field: /^素材/u,
    value: "〒100-0001 東京都千代田区千代田1-1 の公園で拾った落ち葉",
    kinds: ["郵便番号", "住所"],
    shown: ["郵便番号らしい文字があります（〒●●●-●●●●）", "住所らしい文字があります（●●●●●●●●●●●-●）"],
    raw: ["100-0001", "千代田区千代田1-1"],
  },
  {
    screen: "youroku",
    path: "/ai/youroku",
    inputHeading: "指導要録の材料を入力",
    field: /^今年のエピソード/u,
    value: "山田花子ちゃんは090-1234-5678のお家の子で、友だちに優しく声をかけていた。",
    kinds: ["名前", "電話番号"],
    shown: ["名前らしい文字があります（●●●●ちゃん）", "電話番号らしい文字があります（●●●-●●●●-●●●●）"],
    raw: ["山田花子", "090-1234-5678", "1234"],
  },
  {
    screen: "nurie",
    path: "/ai/nurie",
    inputHeading: "ぬりえの題材を入力",
    field: /^テーマ/u,
    value: "さくらちゃんの好きなぞうさんとライオンくん",
    kinds: ["名前"],
    shown: ["名前らしい文字があります（●●●ちゃん）"],
    raw: ["さくら"],
  },
  {
    screen: "illust",
    path: "/ai/illust",
    inputHeading: "イラストの題材を入力",
    field: /^内容/u,
    value: "hanako.yamada@example.jp に送る園庭の大きな木",
    kinds: ["メールアドレス"],
    shown: ["メールアドレスらしい文字があります（●●●●●●.●●●●●●@●●●●●●●.●●）"],
    raw: ["hanako", "yamada", "example"],
  },
  {
    screen: "kotoba",
    path: "/ai/kotoba",
    inputHeading: "言葉や状況を入力",
    field: /^言いたくなった言葉や困っている状況/u,
    value: "たろうくんが靴をはいてくれない",
    kinds: ["名前"],
    shown: ["名前らしい文字があります（●●●くん）"],
    raw: ["たろう"],
  },
  {
    screen: "otayori",
    path: "/ai/otayori",
    inputHeading: "お便りの材料を入力",
    field: /^伝えたいこと/u,
    value: "たろうくんが落ち葉の山に飛び込んだ",
    kinds: ["名前"],
    shown: ["名前らしい文字があります（●●●くん）"],
    raw: ["たろう"],
  },
  {
    screen: "denwa",
    path: "/ai/denwa",
    inputHeading: "電話の内容を入力",
    field: /^伝える事実/u,
    value: "たろうくんが園庭で転んだ",
    kinds: ["名前"],
    shown: ["名前らしい文字があります（●●●くん）"],
    raw: ["たろう"],
  },
  {
    screen: "hiyari",
    path: "/ai/hiyari",
    inputHeading: "ヒヤリハットの出来事を入力",
    field: /^何が起きそうだったか/u,
    value: "たろうくんがブランコの前を横切った",
    kinds: ["名前"],
    shown: ["名前らしい文字があります（●●●くん）"],
    raw: ["たろう"],
  },
  {
    screen: "asobi",
    path: "/ai/asobi",
    inputHeading: "遊びの条件を入力",
    field: /^ねらいや今の様子/u,
    value: "たろうくんが落ち着かないので、静かに過ごしたい",
    kinds: ["名前"],
    shown: ["名前らしい文字があります（●●●くん）"],
    raw: ["たろう"],
  },
  {
    screen: "hattatsu",
    path: "/ai/hattatsu",
    inputHeading: "困っている場面を入力",
    field: /^困っている場面/u,
    value: "たろうくんが片づけの時間に泣く",
    kinds: ["名前"],
    shown: ["名前らしい文字があります（●●●くん）"],
    raw: ["たろう"],
  },
  {
    screen: "ehon",
    path: "/ai/ehon",
    inputHeading: "絵本の条件を入力",
    field: /^どんな絵本を探しているか/u,
    value: "たろうくんが弟にやさしくなれる絵本",
    kinds: ["名前"],
    shown: ["名前らしい文字があります（●●●くん）"],
    raw: ["たろう"],
  },
];

export default async function aiComposePrivacyHints({ page, step, login, signedInHome, account, options, expect }) {
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const outgoing = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/") && request.method() !== "GET") outgoing.push(`${request.method()} ${new URL(request.url()).pathname}`);
  });

  for (const target of SCREENS) {
    const hintsId = `#${target.screen}-privacy-hints`;
    const privacyCard = page.locator(`section[aria-labelledby="${target.screen}-privacy-title"]`);
    await page.goto(target.path);
    await page.getByRole("heading", { name: target.inputHeading, exact: true }).waitFor();

    await COMPOSE_FILLS[target.screen](page);
    await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
    await page.getByRole("heading", { name: "個人情報の確認", exact: true }).waitFor();
    expect(await page.locator(hintsId).count() === 0, `${target.screen}: 個人情報を含まない入力では案内を出さないはず`);
    expect(await privacyCard.getByRole("button", { name: "確認して続ける", exact: true }).getAttribute("aria-describedby") === null, `${target.screen}: 案内がないときは「確認して続ける」に説明を結び付けないはず`);
    await step(`${target.screen} › ボタン「確認へ進む」（個人情報を含まない入力）→ 案内を出さず、今までの確認の文言だけ`, { screen: target.screen });

    await privacyCard.getByRole("button", { name: "入力に戻る", exact: true }).click();
    await page.getByRole("textbox", { name: target.field }).fill(target.value);
    await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
    await page.getByRole("heading", { name: "個人情報の確認", exact: true }).waitFor();
    const hints = page.locator(hintsId);
    await hints.waitFor();
    const visible = await hints.getByRole("listitem").evaluateAll((items) => items.map((item) => [...item.childNodes].filter((node) => !node.classList?.contains("sr-only")).map((node) => node.textContent).join("")));
    expect(JSON.stringify(visible) === JSON.stringify(target.shown), `${target.screen}: 案内は ${JSON.stringify(target.shown)} のはず: ${JSON.stringify(visible)}`);
    const shown = await hints.textContent();
    for (const raw of target.raw) expect(!shown.includes(raw), `${target.screen}: 見つかった部分は伏せて示すはず（${raw} が見えている）: ${shown}`);
    const confirm = privacyCard.getByRole("button", { name: "確認して続ける", exact: true });
    expect(await confirm.isEnabled(), `${target.screen}: 見つかっても確認して続けられるはず`);
    expect(await confirm.getAttribute("aria-describedby") === `${target.screen}-privacy-hints`, `${target.screen}: 「確認して続ける」の説明に案内を結び付けるはず`);
    expect(outgoing.length === 0, `${target.screen}: 確認の表示までに API へ送信していないはず: ${JSON.stringify(outgoing)}`);
    await step(`${target.screen} › ボタン「確認へ進む」（個人情報らしい入力）→ ${target.kinds.join("・")}を伏せて示し、続けられる`, { screen: target.screen });

    await confirm.click();
    await privacyCard.waitFor({ state: "detached" });
    expect(outgoing.length === 0, `${target.screen}: 確認して続けるだけでは API へ送信しないはず: ${JSON.stringify(outgoing)}`);
    await step(`${target.screen} › ボタン「確認して続ける」→ 確認の段が閉じ、送信はまだしない`, { screen: target.screen });
  }
}
