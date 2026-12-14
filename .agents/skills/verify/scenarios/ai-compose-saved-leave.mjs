export const feature = "ai-compose";
export const screens = ["mail", "seisaku", "youroku"];

const FEATURES = [
  {
    screen: "mail",
    heading: "返信の材料を入力",
    generate: "返信文面を生成",
    fill: async (page) => {
      await page.getByLabel("受信したメール").fill("園庭開放は中止です。振替日は未定です。");
      await page.getByLabel("返信で伝える要点").fill("了解した。振替日が決まってから案内する。");
    },
    material: (page) => page.getByLabel("返信で伝える要点"),
  },
  {
    screen: "seisaku",
    heading: "製作の材料を入力",
    generate: "製作レシピを生成",
    fill: async (page) => {
      await page.getByRole("textbox", { name: /^素材/u }).fill("落ち葉、画用紙、のり");
      await page.getByRole("textbox", { name: /^対象年齢/u }).fill("3〜4歳");
      await page.getByRole("textbox", { name: /^季節/u }).fill("秋");
    },
    material: (page) => page.getByRole("textbox", { name: /^季節/u }),
  },
  {
    screen: "youroku",
    heading: "指導要録の材料を入力",
    generate: "指導要録を生成",
    fill: async (page) => {
      await page.getByRole("combobox", { name: /^学年/u }).selectOption("年長");
      await page.getByRole("textbox", { name: /^今年のエピソード/u }).fill("積み木で長い道を作り、隣の友達に通してよいと声をかけた。");
    },
    material: (page) => page.getByRole("textbox", { name: /^今年のエピソード/u }),
  },
];

export default async function aiComposeSavedLeave({ page, run, step, login, account, options, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic` か `launch --ai-env` で起動した run が必要");
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await page.getByText("ログイン中", { exact: true }).waitFor();

  const prompts = [];
  page.on("dialog", async (dialog) => {
    prompts.push(dialog.type());
    if (dialog.type() === "beforeunload") await dialog.dismiss();
    else await dialog.accept();
  });
  const reloadPrompts = async () => {
    prompts.length = 0;
    await page.reload().catch(() => undefined);
    await page.waitForLoadState("load");
    return prompts.filter((type) => type === "beforeunload").length;
  };

  const home = page.getByRole("navigation").getByRole("link", { name: "ホーム", exact: true }).first();
  const editor = page.getByRole("region", { name: "下書きの編集と保存" });
  const generateAndSave = async (app, { beforeGenerate = async () => undefined, afterGenerate = async () => undefined } = {}) => {
    await page.goto(`/ai/${app.screen}`);
    await page.getByRole("heading", { name: app.heading, exact: true }).waitFor();
    await app.fill(page);
    await beforeGenerate();
    await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
    await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
    await page.getByRole("button", { name: app.generate, exact: true }).click();
    await afterGenerate();
    await editor.getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 60_000 });
    const runId = new URL(page.url()).searchParams.get("runId");
    expect(runId !== null, `${app.screen} の生成後は URL に runId が入るはず: ${page.url()}`);
    return runId;
  };
  const leavesToHomeWithoutPrompt = async (label) => {
    prompts.length = 0;
    await home.click();
    await page.waitForURL((url) => url.pathname === "/", { timeout: 10_000 });
    expect(prompts.length === 0, `${label}: ホームへ移るとき確認は出ないはず: ${prompts.join(",")}`);
  };

  for (const app of FEATURES) {
    const runId = await generateAndSave(app);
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
    await editor.getByText("下書きを保存しました。", { exact: true }).or(editor.getByRole("textbox").first()).first().waitFor({ timeout: 60_000 });
    await step(`${app.screen} › 下書きを保存して再読み込み → 離脱の確認なし`, { screen: app.screen });

    await generateAndSave(app);
    await leavesToHomeWithoutPrompt(`${app.screen} の材料が残った保存済みの下書き`);
    await step(`${app.screen} › 材料が残った保存済みの下書きからナビ「ホーム」→ 確認なしでホーム`, { screen: "home" });
  }

  const [mail] = FEATURES;
  await generateAndSave(mail, {
    beforeGenerate: async () => {
      await page.getByRole("button", { name: "件名と本文を自分で書く", exact: true }).click();
      await page.getByLabel("件名", { exact: true }).fill("手書きの件名");
      await page.getByLabel("本文", { exact: true }).fill("手書きの本文");
    },
    afterGenerate: async () => {
      await page.getByRole("dialog", { name: "編集内容を引き継ぎますか？" }).getByRole("button", { name: "新しい生成結果を使う", exact: true }).click();
    },
  });
  expect(await reloadPrompts() === 1, "mail で生成前の手書きを下書きへ引き継がずに生成したら、再読み込みで離脱の確認が出るはず");
  await page.getByRole("link", { name: "生成前の手動編集へ戻る" }).waitFor();
  await step("mail › 引き継がなかった生成前の手書きがあると、保存後も再読み込みで確認が出る", { screen: "mail" });
}
