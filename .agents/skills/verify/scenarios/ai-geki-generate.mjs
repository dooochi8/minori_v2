export const feature = "ai-compose";
export const screens = ["geki"];

const GENERATED_TITLE = "よいしょ、おおきなかぶ";
const EDITED_TITLE = "みんなで ぬこう、おおきなかぶ";

export default async function aiGekiGenerate({ page, run, step, login, account, options, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await page.getByText("ログイン中", { exact: true }).waitFor();

  const editor = page.getByRole("group", { name: "台本を編集" });
  const titleField = editor.getByRole("textbox", { name: "題名", exact: true });
  const currentRunId = () => new URL(page.url()).searchParams.get("runId");
  const generate = async (name, path) => {
    const before = currentRunId();
    const acceptance = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(path) && response.request().method() === "POST");
    await page.getByRole("button", { name, exact: true }).click();
    const status = (await acceptance).status();
    expect(status === 202, `生成の受付は202のはず: ${status}`);
    await page.waitForURL((url) => url.searchParams.has("runId") && url.searchParams.get("runId") !== before, { timeout: 30_000 });
    await page.getByRole("button", { name: "劇脚本を再生成", exact: true }).waitFor({ timeout: 60_000 });
    await page.getByText("AIの下書きを取得しました。配役と台本を確認して編集してください。", { exact: true }).waitFor({ timeout: 60_000 });
  };

  await page.goto("/ai/geki");
  await page.getByRole("heading", { name: "劇の条件を入力", exact: true }).waitFor();
  await page.getByRole("combobox", { name: /^学年/u }).selectOption("年少（3歳児）");
  await page.getByRole("textbox", { name: /^子どもの人数/u }).fill("6");
  await page.getByRole("combobox", { name: /^台本の長さ/u }).selectOption("5分程度");
  await page.getByRole("textbox", { name: /^物語のテーマ/u }).fill("みんなで大きなかぶを抜く");
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("heading", { name: "入力を確認しました", exact: true }).waitFor();
  await step("geki に学年・人数・長さ・テーマを入力して確認", { screen: "geki" });

  await generate("劇脚本を生成", "/ai-runs");
  const firstRunId = currentRunId();
  expect(await titleField.inputValue() === GENERATED_TITLE, `題名に合成Providerの題名が入るはず: ${await titleField.inputValue()}`);
  const castRoles = await editor.getByRole("region", { name: "配役一覧" }).getByRole("textbox", { name: "役名", exact: true }).evaluateAll((inputs) => inputs.map((input) => input.value));
  expect(castRoles.join("/") === "おじいさん/いぬ/ねずみ", `配役一覧は役名ごとの行で出るはず: ${castRoles.join("/")}`);
  const sceneCount = await editor.getByRole("region", { name: "台本" }).getByRole("heading", { level: 4 }).count();
  expect(sceneCount === 2, `台本は場面ごとに出るはず: ${sceneCount}`);
  expect(await editor.getByRole("status").filter({ hasText: "配役と台本を確認してください。" }).count() === 0, "合成の台本は配役の検査を満たすはず");
  await step("geki › ボタン「劇脚本を生成」→ 題名・配役一覧・場面ごとの台本を表示", { screen: "geki" });

  await titleField.fill(EDITED_TITLE);
  await editor.getByRole("button", { name: "役を足す", exact: true }).click();
  await editor.getByRole("region", { name: "配役一覧" }).getByRole("textbox", { name: "役名", exact: true }).last().fill("かぶ");
  const notices = editor.getByRole("status").filter({ hasText: "配役と台本を確認してください。" });
  await notices.waitFor();
  const noticeText = await notices.textContent();
  expect(noticeText.includes("配役の人数の合計（7人）が、子どもの人数（6人）と合っていません。"), `人数の不一致を知らせるはず: ${noticeText}`);
  expect(noticeText.includes("セリフのない役があります。"), `出番のない役を知らせるはず: ${noticeText}`);
  await step("geki › 題名を編集し「役を足す」で役「かぶ」を足す → 人数の不一致と出番のない役の注意", { screen: "geki" });

  await page.getByRole("navigation").getByRole("link", { name: "ホーム" }).first().click();
  const dialog = page.getByRole("dialog", { name: "入力内容を破棄しますか？" });
  await dialog.waitFor();
  await step("geki › 編集中にナビ「ホーム」→ 破棄の確認", { screen: "geki" });
  await dialog.getByRole("button", { name: "編集を続ける", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  expect(new URL(page.url()).pathname === "/ai/geki" && await titleField.inputValue() === EDITED_TITLE, "編集を続けると画面と編集内容が残るはず");

  await generate("劇脚本を再生成", "/regenerations");
  expect(currentRunId() !== firstRunId, "再生成で別の run になるはず");
  expect(await titleField.inputValue() === GENERATED_TITLE, `再生成の下書きで編集を置き換えるはず: ${await titleField.inputValue()}`);
  await step("geki › ボタン「劇脚本を再生成」→ 新しい下書き", { screen: "geki" });
}
