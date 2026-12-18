import { MAIL_REPLY_FIXTURES } from "../packages/contracts/dist/index.js";
import { nonExampleEmails } from "./app-store-screenshot-rules.mjs";
import { COMPOSE_FILLS } from "../.agents/skills/verify/scenarios/support/compose-inputs.mjs";
import { settleMotion } from "../.agents/skills/verify/scenarios/support/motion.mjs";

export const feature = "app-store-screenshots";
export const screens = ["home", "mail", "nurie", "geki", "runs", "shared"];

const [MAIL_FIXTURE] = MAIL_REPLY_FIXTURES;

async function settle(page, top = null) {
  await settleMotion(page);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  if (top === null) await page.evaluate(() => window.scrollTo(0, 0));
  else await top.evaluate((element) => element.scrollIntoView({ block: "start" }));
  await settleMotion(page);
}

async function confirmInput(page, heading) {
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  const privacy = page.getByRole("button", { name: "確認して続ける", exact: true });
  await privacy.click();
  await page.getByRole("heading", { name: heading, exact: true }).waitFor();
}

async function accepted(page, click) {
  const response = page.waitForResponse((candidate) => new URL(candidate.url()).pathname.endsWith("/ai-runs") && candidate.request().method() === "POST");
  await click();
  return (await response).status();
}

export default async function appStoreScreenshots({ page, run, step: capture, login, signedInHome, account, options, expect }) {
  const step = async (id, screenOptions) => {
    const leaked = nonExampleEmails(await page.locator("body").innerText());
    expect(leaked.length === 0, `${id}: 例示用でないメールアドレスが画面に出ている: ${leaked.join("、")}`);
    await capture(id, screenOptions);
  };
  expect(run.aiAvailable === true, "`launch --synthetic`（合成Provider）か `launch --ai-env`（開発環境の本物の画像生成）で起動した run が必要");
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(nonExampleEmails(user.email).length === 0, `画面写真の利用者は例示用のメールアドレスで作る: ${user.email}`);
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  await page.getByRole("heading", { name: "使いたいサポートを選ぶ", exact: true }).waitFor();
  await settle(page);
  await step("home", { screen: "home", fullPage: false });

  await page.goto("/ai/mail");
  await page.getByRole("heading", { name: "返信の材料を入力", exact: true }).waitFor();
  await page.getByLabel("受信したメール").fill(MAIL_FIXTURE.input.originalEmail);
  await page.getByLabel("返信で伝える要点").fill(MAIL_FIXTURE.input.replyPoints);
  await confirmInput(page, "入力内容を確認しました");
  expect(await accepted(page, () => page.getByRole("button", { name: "返信文面を生成", exact: true }).click()) === 202, "mail の受付は202のはず");
  const mailResult = page.getByRole("heading", { name: "生成した返信文面", exact: true });
  await mailResult.waitFor({ timeout: 60_000 });
  const editor = page.getByRole("region", { name: "下書きの編集と保存" });
  await editor.getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 30_000 });
  await settle(page, editor);
  await step("mail", { screen: "mail", fullPage: false });

  const share = page.waitForResponse((candidate) => /\/artifacts\/[^/]+\/shares$/u.test(new URL(candidate.url()).pathname) && candidate.request().method() === "POST");
  await editor.getByRole("button", { name: "園内に共有", exact: true }).click();
  expect((await share).ok(), "共有の作成は成功するはず");
  await editor.getByRole("region", { name: "共有snapshot" }).waitFor();

  await page.goto("/ai/nurie");
  await page.getByRole("heading", { name: "ぬりえの題材を入力", exact: true }).waitFor();
  await COMPOSE_FILLS.nurie(page);
  await confirmInput(page, "入力内容を確認しました");
  expect(await accepted(page, () => page.getByRole("button", { name: "ぬりえを生成", exact: true }).click()) === 202, "nurie の受付は202のはず");
  const image = page.getByRole("region", { name: /の生成結果$/u });
  await image.getByRole("img").waitFor({ timeout: 60_000 });
  await image.getByRole("img").evaluate((element) => (element.complete ? undefined : new Promise((resolve) => element.addEventListener("load", resolve, { once: true }))));
  await settle(page, image);
  await step("nurie", { screen: "nurie", fullPage: false });

  await page.goto("/ai/geki");
  await page.getByRole("heading", { name: "劇の条件を入力", exact: true }).waitFor();
  await COMPOSE_FILLS.geki(page);
  await confirmInput(page, "入力を確認しました");
  expect(await accepted(page, () => page.getByRole("button", { name: "劇脚本を生成", exact: true }).click()) === 202, "geki の受付は202のはず");
  await page.getByText("AIの下書きを取得しました。配役と台本を確認して編集してください。", { exact: true }).waitFor({ timeout: 60_000 });
  const gekiEditor = page.getByRole("region", { name: "下書きの編集と保存" });
  await gekiEditor.getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 30_000 });
  await settle(page, gekiEditor);
  await step("geki", { screen: "geki", fullPage: false });

  await page.goto("/runs");
  const history = page.getByRole("list", { name: "AI実行履歴" }).getByRole("link");
  await history.nth(2).waitFor();
  await settle(page);
  await step("runs", { screen: "runs", fullPage: false });

  await page.goto("/shared");
  await page.getByRole("heading", { name: "園の共有", exact: true }).waitFor();
  await page.getByText(MAIL_FIXTURE.draft.subject).first().waitFor();
  await settle(page);
  await step("shared", { screen: "shared", fullPage: false });
}
