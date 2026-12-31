import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";

export const feature = "settings-usage";
export const screens = ["home", "nurie", "mail", "ehon", "usage"];

const BLOCK_TITLE = "今月は画像を作れません。";
const STOPPED_TITLE = "止める額で作れないAppがあります";
const USAGE_LINK = "今月の利用額を確かめる";

async function confirmInput(page) {
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("heading", { name: "入力内容を確認しました", exact: true }).waitFor();
}

async function press(page, name) {
  const accepted = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith("/ai-runs"));
  await page.getByRole("button", { name, exact: true }).click();
  return accepted;
}

export default async function costLines({ page, context, run, step, login, signedInHome, seed, addMember, setMonthlyAiCost, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const owner = await seed({ verified: true, garden: "検証かえで園", role: "owner", name: "検証 園長" });
  const member = await seed({ verified: true, name: "検証 保育士" });
  await addMember(member, owner.garden, "member");
  const goHome = async () => {
    await page.goto("/");
    await signedInHome();
  };

  await setMonthlyAiCost(owner.garden, 1_200);
  expect(await login(owner) === 200, "園長のログインに失敗した");
  await signedInHome();
  await page.getByText("今月の利用額が、知らせる額に達しました", { exact: true }).waitFor();
  await step("home › 知らせる額（1,000円）に達したことを園長に知らせる", { screen: "home", fullPage: false });

  await page.goto("/ai/nurie");
  await COMPOSE_FILLS.nurie(page);
  await confirmInput(page);
  expect(await page.getByText(BLOCK_TITLE, { exact: true }).count() === 0, "知らせる額だけでは、作成画面に案内を出さない");
  await setMonthlyAiCost(owner.garden, 3_000);
  const refused = await press(page, "ぬりえを生成");
  expect(refused.status() === 429, `止める額に達した後の受付は429のはず: ${refused.status()}`);
  await page.getByText(BLOCK_TITLE, { exact: true }).waitFor();
  expect(await page.getByRole("button", { name: "ぬりえを生成", exact: true }).count() === 0, "止まっている間は生成ボタンを出さない");
  expect(await page.getByRole("textbox", { name: /^テーマ/u }).inputValue() === "ぞう", "断られても入力を消さない");
  await step("nurie › 開いている間に止める額に達した →「ぬりえを生成」が429で断られ、理由と入口を出す（入力は残る）", { screen: "nurie" });
  await page.getByRole("button", { name: "もう一度確かめる", exact: true }).click();
  await page.getByText("いま確かめましたが、まだ止まっています。", { exact: true }).waitFor();

  await goHome();
  await page.getByText(STOPPED_TITLE, { exact: true }).waitFor();
  expect(await page.getByText("今月は停止中", { exact: true }).count() === 2, "画像で止まるのは、ぬりえとイラストの2つだけ");
  expect(await page.getByText("利用額で停止中", { exact: true }).count() === 1, "文章で止まるのは、いつも検索する絵本ソムリエだけ");
  await step("home › 止まったAppに「今月は停止中」「利用額で停止中」、園長に利用額への入口を出す", { screen: "home" });

  await page.goto("/ai/ehon");
  await page.getByText("いまは絵本を探せません。", { exact: true }).waitFor();
  await COMPOSE_FILLS.ehon(page);
  expect(await page.getByRole("button", { name: "絵本を探す", exact: true }).isDisabled(), "止まっている間は、絵本を探すボタンを押せないはず");
  await step("ehon › 止める額に達している間は、理由と入口を出し、入力はできる", { screen: "ehon" });

  await page.goto("/ai/mail");
  await page.getByLabel("受信したメール").fill("園庭開放は中止です。振替日は未定です。");
  await page.getByLabel("返信で伝える要点").fill("了解した。振替日が決まってから案内する。");
  await confirmInput(page);
  expect((await press(page, "返信文面を生成")).status() === 202, "止まっている間も、検索しない文章は受け付ける");
  await page.getByRole("heading", { name: "生成した返信文面", exact: true }).waitFor({ timeout: 30_000 });
  await step("mail › 画像と絵本ソムリエが止まっている間も、検索しない文章は作れる", { screen: "mail" });

  await goHome();
  await page.getByRole("link", { name: USAGE_LINK, exact: true }).click();
  const card = page.getByRole("region", { name: "今月の利用額と、止める額" });
  await card.getByText(`${STOPPED_TITLE}。`, { exact: true }).waitFor();
  const title = card.getByRole("heading", { name: "今月の利用額と、止める額" });
  await page.waitForFunction((element) => element === document.activeElement, await title.elementHandle());
  await step("home › リンク「今月の利用額を確かめる」→ 利用状況の「今月の利用額と、止める額」", { screen: "usage" });

  await card.getByRole("button", { name: "額を変える", exact: true }).click();
  await card.getByLabel("止める額（円）").fill("0");
  await card.getByRole("button", { name: "この額に変える", exact: true }).click();
  await card.getByText("額は1円から10,000円までの整数で、知らせる額を止める額以下にしてください。", { exact: true }).waitFor();
  await step("usage › 止める額を0円にはできない", { screen: "usage" });
  await card.getByLabel("知らせる額（円）").fill("4000");
  await card.getByLabel("止める額（円）").fill("5000");
  await card.getByRole("button", { name: "この額に変える", exact: true }).click();
  await card.getByText("額を変えました。", { exact: true }).waitFor();
  await card.getByText(`${STOPPED_TITLE}。`, { exact: true }).waitFor({ state: "detached" });
  await step("usage › 止める額を5,000円に上げる → 停止が外れる", { screen: "usage" });

  await page.goto("/ai/nurie");
  await COMPOSE_FILLS.nurie(page);
  await confirmInput(page);
  expect((await press(page, "ぬりえを生成")).status() === 202, "額を上げた後は受け付ける");
  await page.getByRole("region", { name: /の生成結果$/u }).getByRole("img").waitFor({ timeout: 60_000 });
  await step("nurie › 額を上げた後は、また作れる", { screen: "nurie" });

  await setMonthlyAiCost(owner.garden, 5_000);
  await context.clearCookies();
  expect(await login(member) === 200, "職員のログインに失敗した");
  await signedInHome();
  await page.getByText(STOPPED_TITLE, { exact: true }).waitFor();
  expect(await page.getByRole("link", { name: USAGE_LINK, exact: true }).count() === 0, "職員には利用額への入口を出さない");
  await page.goto("/ai/nurie");
  await page.getByText("急ぐときは園長（管理者）に相談してください。", { exact: false }).waitFor();
  expect(await page.getByRole("link", { name: USAGE_LINK, exact: true }).count() === 0, "職員の作成画面にも利用額への入口を出さない");
  await step("nurie › 職員には、いつ作れるようになるかと、園長への相談を伝える", { screen: "nurie" });
}
