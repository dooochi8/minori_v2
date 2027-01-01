import { MAIL_REPLY_FIXTURES } from "../../../../packages/contracts/dist/index.js";
import { nonExampleEmails } from "../../../../scripts/app-store-screenshot-rules.mjs";
import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";
import { settleMotion } from "./support/motion.mjs";

export const feature = "ai-compose";
export const screens = ["home", "mail", "nurie", "geki", "runs", "shared"];

const [MAIL_FIXTURE] = MAIL_REPLY_FIXTURES;

async function settle(page, top = null) {
  await settleMotion(page);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  if (top === null) await page.evaluate(() => window.scrollTo(0, 0));
  else await top.evaluate((element) => element.scrollIntoView({ block: "start" }));
  await settleMotion(page);
}

async function visibleText(page) {
  const fields = await page.locator("input, textarea").evaluateAll((elements) => elements.map((element) => element.value));
  return [await page.locator("body").innerText(), ...fields].join("\n");
}

async function confirmInput(page, heading) {
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("heading", { level: 2, name: heading, exact: true }).waitFor();
}

async function acceptanceStatus(page, click) {
  const response = page.waitForResponse((candidate) => new URL(candidate.url()).pathname.endsWith("/ai-runs") && candidate.request().method() === "POST");
  await click();
  return (await response).status();
}

export default async function appStoreScreenshots({ page, run, step, login, signedInHome, account, options, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic`（合成Provider）か `launch --ai-env` で起動した run が必要");
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(nonExampleEmails(user.email).length === 0, `画面写真の利用者は例示用のメールアドレスで作る: ${user.email}`);
  const shot = async (id) => {
    const leaked = nonExampleEmails(await visibleText(page));
    if (leaked.length > 0) throw new Error(`${id}: 例示用でないメールアドレスが画面か入力欄にある: ${leaked.join("、")}`);
    await step(id, { screen: id, fullPage: false });
  };
  let generated = 0;
  const generate = async (button) => {
    expect(await acceptanceStatus(page, () => page.getByRole("button", { name: button, exact: true }).click()) === 202, `「${button}」の受付は202のはず`);
    generated += 1;
  };

  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();
  await page.getByRole("heading", { name: "使いたいサポートを選ぶ", exact: true }).waitFor();
  await settle(page);
  await shot("home");

  await page.goto("/ai/mail");
  await page.getByRole("heading", { name: "返信の材料を入力", exact: true }).waitFor();
  await page.getByLabel("受信したメール").fill(MAIL_FIXTURE.input.originalEmail);
  await page.getByLabel("返信で伝える要点").fill(MAIL_FIXTURE.input.replyPoints);
  await confirmInput(page, "入力内容を確認しました");
  await generate("返信文面を生成");
  await page.getByRole("heading", { name: "生成した返信文面", exact: true }).waitFor({ timeout: 60_000 });
  const editor = page.getByRole("region", { name: "下書きの編集と保存" });
  await editor.getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 30_000 });
  await settle(page, editor);
  await shot("mail");

  const share = page.waitForResponse((candidate) => /\/artifacts\/[^/]+\/shares$/u.test(new URL(candidate.url()).pathname) && candidate.request().method() === "POST");
  await editor.getByRole("button", { name: "園内に共有", exact: true }).click();
  expect((await share).ok(), "共有の作成は成功するはず");
  await editor.getByRole("region", { name: "共有snapshot" }).waitFor();

  await page.goto("/ai/nurie");
  await page.getByRole("heading", { name: "ぬりえの題材を入力", exact: true }).waitFor();
  await COMPOSE_FILLS.nurie(page);
  await confirmInput(page, "入力内容を確認しました");
  await generate("ぬりえを生成");
  const image = page.getByRole("region", { name: /の生成結果$/u });
  await image.getByRole("img").waitFor({ timeout: 60_000 });
  await image.getByRole("img").evaluate((element) => (element.complete ? undefined : new Promise((resolve) => element.addEventListener("load", resolve, { once: true }))));
  await settle(page, image);
  await shot("nurie");

  await page.goto("/ai/geki");
  await page.getByRole("heading", { name: "劇の条件を入力", exact: true }).waitFor();
  await COMPOSE_FILLS.geki(page);
  await confirmInput(page, "入力を確認しました");
  await generate("劇脚本を生成");
  await page.getByText("AIの下書きを取得しました。配役と台本を確認して編集してください。", { exact: true }).waitFor({ timeout: 60_000 });
  const gekiEditor = page.getByRole("region", { name: "下書きの編集と保存" });
  await gekiEditor.getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 30_000 });
  await settle(page, gekiEditor);
  await shot("geki");

  await page.goto("/runs");
  await page.getByRole("list", { name: "AI実行履歴" }).getByRole("link").nth(generated - 1).waitFor();
  await settle(page);
  await shot("runs");

  await page.goto("/shared");
  await page.getByRole("heading", { name: "園の共有", exact: true }).waitFor();
  const sharedItem = page.getByRole("link").filter({ hasText: MAIL_FIXTURE.draft.subject }).first();
  await sharedItem.waitFor();
  await settle(page);
  await shot("shared");

  await sharedItem.click();
  await page.getByRole("button", { name: "共有を解除", exact: true }).click();
  await page.getByRole("button", { name: "解除する", exact: true }).click();
  await page.getByText("共有を解除しました", { exact: true }).waitFor();
}
