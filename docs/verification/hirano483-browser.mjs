import assert from "node:assert/strict";

// cua_repl の検証タブを渡す。操作対象はローカル合成フォームだけ。
export async function verifyPreservation(tab) {
  const page = tab.playwright;
  const button = (name) => page.getByRole("button", { name, exact: true });
  const draft = () => page.getByRole("textbox", { name: "いまの下書き", exact: true });
  const input = () => page.getByRole("textbox", { name: "入力", exact: true });
  const results = [];
  const run = async (name, check) => {
    try {
      await tab.reload();
      await input().fill("園だより");
      await button("確認へ進む").click();
      await button("確認して続ける").click();
      await draft().waitFor({ state: "visible" });
      await check();
      results.push({ name, passed: true });
    } catch (error) {
      results.push({ name, passed: false, error: error.message });
    }
  };
  await run("入力に戻る・元入力変更で文書と共有を保持", async () => {
    await draft().fill("保持する手動本文");
    await button("版として保存").click();
    await button("共有する").click();
    await tab.getAXState({ emit: false });
    await button("入力に戻る").click();
    await tab.getAXState({ emit: false });
    assert.equal(await draft().count(), 1, "入力に戻った後も下書きが存在する");
    await input().fill("園だより追記");
    await button("確認へ進む").click();
    await button("確認して続ける").click();
    await page.getByText("AI原文 2：", { exact: false }).waitFor({ state: "visible" });
    await tab.getAXState({ emit: false });
    assert.equal(await draft().evaluate((element) => element.value), "保持する手動本文");
    assert.equal(await page.getByText("保存した版 1/20", { exact: true }).count(), 1);
    assert.equal(await page.getByRole("heading", { name: "共有した内容", exact: true }).count(), 1);
    assert.equal(await page.locator(".shared-form-versions").getByText("保持する手動本文", { exact: true }).count(), 1);
    assert.equal(await page.locator('[aria-labelledby="shared-form-snapshot"]').getByText("保持する手動本文", { exact: true }).count(), 1);
  });
  await run("手動B→再生成B→再生成Cで本文Bを保持", async () => {
    const text = "再生成の原文です。2回目。送信はしません。";
    await draft().fill(text);
    await button("再生成").click();
    await page.getByText("AI原文 2：", { exact: false }).waitFor({ state: "visible" });
    await tab.getAXState({ emit: false });
    await button("再生成").click();
    await page.getByText("AI原文 3：", { exact: false }).waitFor({ state: "visible" });
    await tab.getAXState({ emit: false });
    assert.equal(await draft().evaluate((element) => element.value), text);
    assert.equal(await page.getByText("保存した版 0/20", { exact: true }).count(), 1);
  });
  await run("新規作成のキャンセルは全内容保持、確認後だけ初期化", async () => {
    await draft().fill("破棄確認の検証本文");
    await button("版として保存").click();
    await button("共有する").click();
    const readContent = () => page.evaluate(() => ({
      input: document.querySelector("#shared-form-input").value,
      draft: document.querySelector("#shared-form-draft")?.value ?? null,
      originals: document.querySelector(".shared-form-originals")?.textContent ?? null,
      versions: document.querySelector(".shared-form-versions")?.textContent ?? null,
      snapshot: document.querySelector('[aria-labelledby="shared-form-snapshot"]')?.textContent ?? null,
    }));
    await tab.getAXState({ emit: false });
    const before = await readContent();
    const cancelClick = button("新しく作成").click();
    let canceled;
    for (let attempt = 0; attempt < 20 && canceled === undefined; attempt += 1) {
      canceled = await tab.getJsDialog();
    }
    assert.equal(canceled?.type, "confirm");
    await canceled.dismiss();
    await cancelClick;
    await tab.getAXState({ emit: false });
    assert.deepEqual(await readContent(), before);
    const confirmClick = button("新しく作成").click();
    let confirmed;
    for (let attempt = 0; attempt < 20 && confirmed === undefined; attempt += 1) {
      confirmed = await tab.getJsDialog();
    }
    assert.equal(confirmed?.type, "confirm");
    await confirmed.accept();
    await confirmClick;
    await tab.getAXState({ emit: false });
    const cleared = await readContent();
    for (const key of Object.keys(before)) assert.equal(cleared[key], key === "input" ? "" : null);
    await input().fill("新規入力");
    await button("確認へ進む").click();
    await button("確認して続ける").click();
    await draft().waitFor({ state: "visible" });
    assert.equal(await draft().evaluate((element) => element.value), "合成の下書きです。送信はしません。");
    assert.equal(await page.getByText("保存した版 0/20", { exact: true }).count(), 1);
  });
  return results;
}
