import { composeColumns } from "./support/compose-layout.mjs";

export const feature = "ai-compose";
export const screens = ["mail"];

export default async function aiMailOrder({ page, run, step, login, signedInHome, account, options, expect }) {
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const top = async (locator) => {
    const box = await locator.boundingBox();
    expect(box !== null, `位置を測れない要素がある: ${locator}`);
    return box.y + await page.evaluate(() => window.scrollY);
  };
  const expectOrder = async (entries) => {
    const positions = [];
    for (const [name, locator] of entries) positions.push([name, await top(locator)]);
    for (let index = 1; index < positions.length; index += 1) {
      expect(positions[index - 1][1] < positions[index][1], `「${positions[index - 1][0]}」は「${positions[index][0]}」より上にあるはず: ${JSON.stringify(positions)}`);
    }
  };

  await page.goto("/ai/mail");
  const inputHeading = page.getByRole("heading", { name: "返信の材料を入力", exact: true });
  await inputHeading.waitFor();
  const manualToggle = page.getByRole("button", { name: "件名と本文を自分で書く", exact: true });
  await manualToggle.waitFor();
  expect(await manualToggle.getAttribute("aria-expanded") === "false", "手動の編集欄は最初は閉じているはず");
  expect(await page.getByRole("heading", { name: "件名と本文を編集", exact: true }).count() === 0, "生成前に手動の編集欄を出さないはず");
  await step("mail を開く → 手動の編集欄は閉じていて、「件名と本文を自分で書く」がある", { screen: "mail" });

  await page.getByLabel("受信したメール").fill("園庭開放は中止です。振替日は未定です。");
  await page.getByLabel("返信で伝える要点").fill("了解した。振替日が決まってから案内する。");
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  const confirmedHeading = page.getByRole("heading", { name: run.synthetic ? "入力内容を確認しました" : "この機能はまだ公開されていません", exact: true });
  await confirmedHeading.waitFor();
  const generateHeading = page.getByRole("heading", { name: "返信文面の生成", exact: true });
  await expectOrder([
    ["返信の材料を入力", inputHeading],
    ["確認の結果", confirmedHeading],
    ["返信文面の生成", generateHeading],
    ["件名と本文を自分で書く", manualToggle],
  ]);
  await step("mail › ボタン「確認して続ける」→ 確認のすぐ下に生成、その下に手動で書く入口", { screen: "mail", fullPage: true });

  if (!run.synthetic) {
    const generate = page.getByRole("button", { name: "返信文面を生成（準備中）", exact: true });
    expect(await generate.isDisabled(), "生成できない環境では生成ボタンを押せないはず");
    const note = (await page.locator("#mail-generation-note").textContent()) ?? "";
    expect(note.includes("準備中") && note.includes("件名と本文を自分で書く"), `準備中の説明に手動で書く入口を案内するはず: ${note}`);
    await manualToggle.click();
    const manualHeading = page.getByRole("heading", { name: "件名と本文を編集", exact: true });
    await manualHeading.waitFor();
    expect(await manualToggle.getAttribute("aria-expanded") === "true", "開いた入口は aria-expanded=true のはず");
    const openedNote = (await page.locator("#mail-generation-note").textContent()) ?? "";
    expect(openedNote.includes("下の編集欄"), `開いた後の説明は編集欄を案内するはず: ${openedNote}`);
    await expectOrder([
      ["返信文面の生成", generateHeading],
      ["件名と本文を自分で書く", manualToggle],
      ["件名と本文を編集", manualHeading],
    ]);
    const toggleTop = await top(manualToggle);
    await page.getByLabel("件名", { exact: true }).fill("園庭開放の中止について");
    expect(await manualToggle.isDisabled(), "内容がある手動の編集欄は閉じられないはず");
    await page.getByText("入力した内容があるため、編集欄は閉じられません。", { exact: true }).waitFor();
    expect(await top(manualToggle) === toggleTop, "入力しても入口の位置は動かないはず");
    await page.getByLabel("件名", { exact: true }).fill("");
    expect(await manualToggle.isEnabled() && await manualHeading.isVisible(), "内容を消しても編集欄は開いたまま、入口は再び押せるはず");
    await step("mail › ボタン「件名と本文を自分で書く」→ 生成の下に手動の編集欄が開き、入力中は閉じられない", { screen: "mail", fullPage: true });
    await manualToggle.click();
    await manualHeading.waitFor({ state: "detached" });
    expect(await manualToggle.getAttribute("aria-expanded") === "false", "閉じた入口は aria-expanded=false のはず");
    await step("mail › ボタン「件名と本文を自分で書く」（2回目）→ 空の編集欄を閉じる", { screen: "mail" });
    return;
  }

  const acceptance = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/ai-runs") && response.request().method() === "POST");
  await page.getByRole("button", { name: "返信文面を生成", exact: true }).click();
  const acceptanceStatus = (await acceptance).status();
  expect(acceptanceStatus === 202, `実行の受付は202のはず: ${acceptanceStatus}`);
  const resultHeading = page.getByRole("heading", { name: "生成した返信文面", exact: true });
  await resultHeading.waitFor({ timeout: 60_000 });
  const editor = page.getByRole("region", { name: "下書きの編集と保存" });
  await editor.getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 30_000 });
  const sideBySide = await composeColumns(page) === "two";
  if (sideBySide) {
    const [inputBox, resultBox] = [await inputHeading.boundingBox(), await resultHeading.boundingBox()];
    expect(resultBox.x >= inputBox.x + inputBox.width, `広い画面では結果が入力の右の列に出るはず: 入力 ${Math.round(inputBox.x)}〜${Math.round(inputBox.x + inputBox.width)}px / 結果 ${Math.round(resultBox.x)}px`);
    await expectOrder([
      ["返信の材料を入力", inputHeading],
      ["返信文面の生成", generateHeading],
    ]);
    await expectOrder([
      ["生成した返信文面", resultHeading],
      ["下書きの編集と保存", editor],
    ]);
    const [inputTop, resultTop] = [await top(inputHeading), await top(resultHeading)];
    expect(Math.abs(inputTop - resultTop) <= 2, `広い画面では結果の列が入力の列と同じ高さから始まるはず: 入力 ${inputTop} / 結果 ${resultTop}`);
  } else {
    await expectOrder([
      ["返信の材料を入力", inputHeading],
      ["返信文面の生成", generateHeading],
      ["生成した返信文面", resultHeading],
      ["下書きの編集と保存", editor],
    ]);
  }
  expect(await page.getByRole("button", { name: "件名と本文を自分で書く", exact: true }).count() === 0, "生成結果があるときは手動で書く入口を出さないはず");
  await step(sideBySide ? "mail › ボタン「返信文面を生成」→ 右の列の上に結果、その下に結果の編集" : "mail › ボタン「返信文面を生成」→ 生成の下に結果、その下に結果の編集", { screen: "mail", fullPage: true });
}
