import { settleMotion } from "./support/motion.mjs";

export const feature = "ai-compose";
export const screens = ["mail", "seisaku", "youroku"];

const FEATURES = [
  {
    screen: "mail",
    heading: "返信の材料を入力",
    generate: "返信文面を生成",
    regenerate: "返信文面を再生成",
    fill: async (page) => {
      await page.getByLabel("受信したメール").fill("園庭開放は中止です。振替日は未定です。");
      await page.getByLabel("返信で伝える要点").fill("了解した。振替日が決まってから案内する。");
    },
    material: (page) => page.getByLabel("返信で伝える要点"),
    draftField: "本文",
  },
  {
    screen: "seisaku",
    heading: "製作の材料を入力",
    generate: "製作レシピを生成",
    regenerate: "製作レシピを再生成",
    fill: async (page) => {
      await page.getByRole("textbox", { name: /^素材/u }).fill("落ち葉、画用紙、のり");
      await page.getByRole("textbox", { name: /^対象年齢/u }).fill("3〜4歳");
      await page.getByRole("textbox", { name: /^季節/u }).fill("秋");
    },
    material: (page) => page.getByRole("textbox", { name: /^季節/u }),
    draftField: "ねらい",
  },
  {
    screen: "youroku",
    heading: "指導要録の材料を入力",
    generate: "指導要録を生成",
    regenerate: "指導要録を再生成",
    fill: async (page) => {
      await page.getByRole("combobox", { name: /^学年/u }).selectOption("年長");
      await page.getByRole("textbox", { name: /^今年のエピソード/u }).fill("積み木で長い道を作り、隣の友達に通してよいと声をかけた。");
    },
    material: (page) => page.getByRole("textbox", { name: /^今年のエピソード/u }),
    draftField: "文案",
  },
];

const DRAFT_SAVE = "**/api/v1/drafts/*";
const failDraftSave = (route) => (route.request().method() === "PUT" ? route.fulfill({ status: 500, contentType: "application/json", body: "{}" }) : route.fallback());

export default async function aiComposeSavedLeave({ page, run, step, login, signedInHome, seed, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic` か `launch --ai-env` で起動した run が必要");
  const user = await seed({ verified: true, garden: "検証もみじ園", role: "owner", name: "検証 離脱確認" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const prompts = [];
  const unexpectedDialogs = [];
  let stayOnPrompt = true;
  let onAnswered = () => {};
  page.on("dialog", async (dialog) => {
    if (dialog.type() !== "beforeunload") {
      unexpectedDialogs.push(`${dialog.type()}: ${dialog.message()}`);
      await dialog.dismiss();
      return;
    }
    prompts.push(dialog.type());
    if (stayOnPrompt) await dialog.dismiss();
    else await dialog.accept();
    onAnswered();
  });
  const reloadPrompts = async () => {
    prompts.length = 0;
    const answered = new Promise((resolve) => { onAnswered = resolve; });
    await Promise.race([page.reload({ timeout: 15_000 }), answered]);
    await page.waitForLoadState("load");
    return prompts.length;
  };

  const home = page.getByRole("navigation").getByRole("link", { name: "ホーム", exact: true }).first();
  const editor = page.getByRole("region", { name: "下書きの編集と保存" });
  const draftSaved = editor.getByText("下書きを保存しました。", { exact: true });
  const openConfirmed = async (app) => {
    await page.goto(`/ai/${app.screen}`);
    await page.getByRole("heading", { level: 2, name: app.heading, exact: true }).waitFor();
    await app.fill(page);
  };
  const confirmAndGenerate = async (app) => {
    await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
    await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
    await page.getByRole("button", { name: app.generate, exact: true }).click();
  };
  const waitSavedRun = async (app) => {
    await draftSaved.waitFor({ timeout: 60_000 });
    const runId = new URL(page.url()).searchParams.get("runId");
    expect(runId !== null, `${app.screen} の生成後は URL に runId が入るはず: ${page.url()}`);
    return runId;
  };

  const editBeforeReload = editor.getByRole("region", { name: "再読込前の未保存の編集" });
  const failSaving = async (app, text) => {
    await page.route(DRAFT_SAVE, failDraftSave);
    await editor.getByRole("textbox", { name: app.draftField, exact: true }).fill(text);
    await editor.getByRole("alert").waitFor({ timeout: 30_000 });
  };
  const restoreSavingAndReload = async (text) => {
    await page.unroute(DRAFT_SAVE, failDraftSave);
    await page.getByRole("button", { name: "保存内容を再読込", exact: true }).click();
    await editBeforeReload.getByText(text).waitFor({ timeout: 30_000 });
  };

  for (const app of FEATURES) {
    await openConfirmed(app);
    await confirmAndGenerate(app);
    const runId = await waitSavedRun(app);
    const material = app.material(page);
    const original = await material.inputValue();
    await material.fill(`${original}（追記）`);
    await home.click();
    const leave = page.getByRole("dialog", { name: "入力内容を破棄しますか？" });
    await leave.waitFor();
    await leave.getByRole("button", { name: "編集を続ける", exact: true }).click();
    await leave.waitFor({ state: "hidden" });
    expect(new URL(page.url()).pathname === `/ai/${app.screen}`, `${app.screen} で「編集を続ける」を押したら入力画面に残るはず: ${page.url()}`);
    expect(await reloadPrompts() === 1, `${app.screen} で下書きの保存後に材料を書き換えたら、再読み込みで離脱の確認が出るはず`);
    expect(await material.inputValue() === `${original}（追記）`, `${app.screen} で離脱の確認を取り消したら、書き換えた材料が残るはず`);
    await step(`${app.screen} › 保存後に材料を書き換えて、ナビ「ホーム」と再読み込み → どちらも確認が出る`, { screen: app.screen });

    await material.fill(original);
    expect(await reloadPrompts() === 0, `${app.screen} で下書きを保存し、材料も生成時のままなら、再読み込みで離脱の確認は出ないはず`);
    expect(new URL(page.url()).searchParams.get("runId") === runId, `${app.screen} の再読み込み後も同じ run を開いているはず: ${page.url()}`);
    await draftSaved.waitFor({ timeout: 60_000 });
    await step(`${app.screen} › 下書きを保存して再読み込み → 離脱の確認なし`, { screen: app.screen });

    await failSaving(app, "保存できなかった書き足し");
    await home.click();
    await leave.waitFor({ timeout: 10_000 });
    expect(new URL(page.url()).pathname === `/ai/${app.screen}`, `${app.screen} で下書きを保存できなかった編集があるときは、確認するまで移動しないはず: ${page.url()}`);
    await step(`${app.screen} › 下書きの編集を保存できないままナビ「ホーム」→ 確認が出る`, { screen: app.screen });
    await leave.getByRole("button", { name: "編集を続ける", exact: true }).click();
    await leave.waitFor({ state: "hidden" });

    await restoreSavingAndReload("保存できなかった書き足し");
    await home.click();
    await leave.waitFor({ timeout: 10_000 });
    expect(new URL(page.url()).pathname === `/ai/${app.screen}`, `${app.screen} で再読込の前の編集が残っているときは、確認するまで移動しないはず: ${page.url()}`);
    await step(`${app.screen} › 再読込の前の編集が残ったままナビ「ホーム」→ 確認が出る`, { screen: app.screen });
    await leave.getByRole("button", { name: "破棄して移動", exact: true }).click();
    await signedInHome();

    await openConfirmed(app);
    await confirmAndGenerate(app);
    await waitSavedRun(app);
    await failSaving(app, "使わないと決める書き足し");
    await restoreSavingAndReload("使わないと決める書き足し");
    const regenerate = page.getByRole("button", { name: app.regenerate, exact: true });
    expect(await regenerate.isDisabled(), `${app.screen} で再読込の前の編集が残っているときは、反映か破棄を選ぶまで再生成できないはず`);
    await settleMotion(page);
    await regenerate.scrollIntoViewIfNeeded();
    await step(`${app.screen} › 再読込の前の編集が残っている → 「${app.regenerate}」を押せない`, { screen: app.screen });
    await editBeforeReload.getByRole("button", { name: "破棄", exact: true }).click();
    await editBeforeReload.waitFor({ state: "hidden" });
    expect(await regenerate.isEnabled(), `${app.screen} で再読込の前の編集を破棄したら、再生成できるはず`);
    await settleMotion(page);
    await regenerate.scrollIntoViewIfNeeded();
    await step(`${app.screen} › 再読込の前の編集を破棄 → 「${app.regenerate}」を押せる`, { screen: app.screen });
    prompts.length = 0;
    await home.click();
    await page.waitForURL((url) => url.pathname === "/", { timeout: 10_000 });
    expect(prompts.length === 0, `${app.screen} の材料が残った保存済みの下書きからホームへ移るとき、確認は出ないはず`);
    await step(`${app.screen} › 再読込の前の編集を破棄し、材料が残った保存済みの下書きからナビ「ホーム」→ 確認なしでホーム`, { screen: "home" });
  }

  const [mail, , youroku] = FEATURES;
  await openConfirmed(mail);
  await page.getByRole("button", { name: "件名と本文を自分で書く", exact: true }).click();
  await page.getByLabel("件名", { exact: true }).fill("手書きの件名");
  await page.getByLabel("本文", { exact: true }).fill("手書きの本文");
  await confirmAndGenerate(mail);
  await page.getByRole("dialog", { name: "編集内容を引き継ぎますか？" }).getByRole("button", { name: "新しい生成結果を使う", exact: true }).click();
  await waitSavedRun(mail);
  expect(await reloadPrompts() === 1, "mail で生成前の手書きを下書きへ引き継がずに生成したら、再読み込みで離脱の確認が出るはず");
  await page.getByRole("link", { name: "生成前の手動編集へ戻る" }).waitFor();
  await step("mail › 引き継がなかった生成前の手書きがあると、保存後も再読み込みで確認が出る", { screen: "mail" });
  stayOnPrompt = false;
  await openConfirmed(mail);
  stayOnPrompt = true;
  await page.getByRole("button", { name: "件名と本文を自分で書く", exact: true }).click();
  await page.getByLabel("件名", { exact: true }).fill("引き継ぐ件名");
  await page.getByLabel("本文", { exact: true }).fill("引き継ぐ本文");
  await confirmAndGenerate(mail);
  await page.getByRole("dialog", { name: "編集内容を引き継ぎますか？" }).getByRole("button", { name: "編集を引き継いで生成", exact: true }).click();
  await waitSavedRun(mail);
  expect(await reloadPrompts() === 0, "mail で生成前の手書きを下書きへ引き継いで保存したら、再読み込みで離脱の確認は出ないはず");
  await step("mail › 生成前の手書きを引き継いで保存 → 再読み込みで確認なし", { screen: "mail" });

  await openConfirmed(mail);
  await page.getByRole("button", { name: "件名と本文を自分で書く", exact: true }).click();
  await page.getByLabel("件名", { exact: true }).fill("引き継ぐ件名");
  await page.getByLabel("本文", { exact: true }).fill("引き継ぐ本文");
  await confirmAndGenerate(mail);
  await page.getByRole("dialog", { name: "編集内容を引き継ぎますか？" }).getByRole("button", { name: "編集を引き継いで生成", exact: true }).click();
  await waitSavedRun(mail);
  await editor.getByRole("textbox", { name: "件名", exact: true }).fill("下書きで書き換えた件名");
  await editor.getByText(/^下書き 改訂 2・/u).waitFor({ timeout: 30_000 });
  await draftSaved.waitFor({ timeout: 30_000 });
  expect(await reloadPrompts() === 1, "mail で引き継いだ手書きを下書きで書き換えて保存したら、元の手書きが残っているので再読み込みで離脱の確認が出るはず");
  await step("mail › 引き継いだ手書きを下書きで書き換えて保存 → 再読み込みで確認が出る", { screen: "mail" });

  stayOnPrompt = false;
  await openConfirmed(youroku);
  stayOnPrompt = true;

  await page.getByRole("textbox", { name: "文案", exact: true }).fill("手書きの文案");
  await page.getByRole("checkbox", { name: "現在の3欄を次の生成に引き継ぐ", exact: true }).uncheck();
  await confirmAndGenerate(youroku);
  await waitSavedRun(youroku);
  expect(await reloadPrompts() === 1, "youroku で生成前の文案を引き継がずに生成したら、再読み込みで離脱の確認が出るはず");
  await step("youroku › 引き継がなかった生成前の文案があると、保存後も再読み込みで確認が出る", { screen: "youroku" });

  expect(unexpectedDialogs.length === 0, `離脱の確認のほかにダイアログが出た: ${unexpectedDialogs.join(" / ")}`);
}
