import { isDeepStrictEqual } from "node:util";

import { misalignedPairs } from "./support/aligned-pairs.mjs";
import { settleMotion } from "./support/motion.mjs";
import { expectQuietButtons } from "./support/quiet-buttons.mjs";
import { withTextApp } from "./support/text-app.mjs";

export const feature = "ai-compose";
export const screens = ["home", "ehon", "runs", "run", "seisaku", "shared", "shared-artifact"];

const BOOK_FIELDS = ["書名", "作者", "出版社", "選んだ理由", "読み聞かせのコツ"];
const FOUND = [
  { title: "あめのひのみずたまり", page: "https://publisher.example/books/ame-no-hi" },
  { title: "かさのなかのおと", page: "https://library.example/books/kasa-no-oto" },
];
const NOTE = "条件に合い、書名をウェブのページで確かめた本は2冊でした。3冊には届いていません。";
const FIRST_REASON = "1冊目の選んだ理由";
const EDITED = "園の雨の散歩の前に読むと、外を見る楽しみが増えそうです。";
const CONDITIONS = { looking_for: "雨の日が楽しみになる絵本", age: "3歳児", scene: "外に出られない日の朝の会" };
const WIDTHS = [1280, 390, 320];

function findField(editor, label) {
  const [, book, field] = /^(\d冊目)の(.+)$/u.exec(label);
  return editor.getByRole("group", { name: book, exact: true }).getByRole("textbox", { name: field, exact: true });
}

const EHON = { id: "ehon", name: "絵本ソムリエ", heading: "絵本を探す", labels: ["1冊目", "2冊目", "探した結果"], generateButton: "絵本を探す", regenerateButton: "絵本をもう一度探す", findField };

const confirmedLinks = (region) => region.getByRole("link", { name: /^確かめたページ（.+）$/u }).evaluateAll((links) =>
  links.map((link) => ({ text: link.textContent, href: link.href, target: link.target, rel: link.rel })));
const linkOf = ({ page }) => ({ text: `確かめたページ（${new URL(page).hostname}）`, href: page, target: "_blank", rel: "noreferrer" });
const bookText = async (book) => {
  const lines = [];
  for (const field of BOOK_FIELDS) lines.push(`${field}：${await book.getByRole("textbox", { name: field, exact: true }).inputValue()}`);
  const [{ href }] = await confirmedLinks(book);
  return [...lines, `確かめたページ：${href}`].join("\n");
};

export default async function aiEhonGenerate(drive) {
  const { page, step, expect } = drive;
  await withTextApp(drive, EHON, async (app) => {
    const { draftField, editor, currentRunId } = app;
    const book = (index) => editor.getByRole("group", { name: `${index + 1}冊目`, exact: true });
    await app.stopsWhenBlank("どんな絵本を探しているかを入力してください。");

    await app.fill();
    const misaligned = await misalignedPairs(page, [["#ehon-age", "#ehon-scene"]]);
    expect(misaligned.length === 0, `横に並ぶ欄の上端と高さが揃うはず:\n${misaligned.join("\n")}`);

    const firstInput = await app.generate();
    expect(isDeepStrictEqual(firstInput, CONDITIONS), `送る入力は画面の3つの欄だけのはず: ${JSON.stringify(firstInput)}`);
    const firstRunId = currentRunId();
    for (const [index, { title }] of FOUND.entries()) {
      expect(await book(index).getByRole("textbox", { name: "書名", exact: true }).inputValue() === title, `${index + 1}冊目は「${title}」のはず`);
      for (const field of BOOK_FIELDS) expect(await book(index).getByRole("textbox", { name: field, exact: true }).inputValue() !== "", `${index + 1}冊目の「${field}」が空でないはず`);
    }
    const links = await confirmedLinks(editor);
    expect(isDeepStrictEqual(links, FOUND.map(linkOf)), `どの本にも、検索で確かめたページのリンクが付くはず: ${JSON.stringify(links)}`);
    await editor.getByText(NOTE, { exact: false }).waitFor();
    await step("ehon › ボタン「絵本を探す」→ 確かめられた2冊だけを、確かめたページのリンクつきで下書きにし、3冊に届かなかったと書く", { screen: "ehon" });

    const viewport = page.viewportSize();
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await settleMotion(page);
      const problems = await editor.evaluate((element) => {
        const { left, right } = element.getBoundingClientRect();
        return [...element.querySelectorAll("*")].filter((child) => {
          const rect = child.getBoundingClientRect();
          return rect.width > 0 && (rect.left < left - 1 || rect.right > right + 1);
        }).map((child) => `${child.tagName} ${child.textContent.slice(0, 20)}`);
      });
      expect(problems.length === 0, `幅${width}：下書きの中身がカードからはみ出さないはず: ${problems.join("、")}`);
      const targets = await editor.getByRole("link", { name: /^確かめたページ/u }).evaluateAll((elements) => elements.map((element) => Number.parseFloat(getComputedStyle(element, "::after").height)));
      expect(targets.every((height) => height >= 44), `幅${width}：リンクを押せる高さは44px以上のはず: ${targets.join("、")}`);
      await book(0).scrollIntoViewIfNeeded();
      await step(`幅 ${width}px：ehon › 1冊ずつのカード`, { screen: "ehon", fullPage: false });
    }
    await page.setViewportSize(viewport);

    await app.edit(FIRST_REASON, EDITED, 2);

    await page.getByRole("textbox", { name: /^年齢/u }).fill("");
    await page.getByRole("textbox", { name: /^使う場面/u }).fill("");
    const secondInput = await app.regenerate();
    expect(isDeepStrictEqual(secondInput, { looking_for: CONDITIONS.looking_for }), `空にした任意の欄は送らないはず: ${JSON.stringify(secondInput)}`);
    expect(await draftField(FIRST_REASON).inputValue() !== EDITED, "探し直した結果は、新しい下書きになるはず");
    await step("ehon › 任意の欄を空にして「絵本をもう一度探す」→ 新しい下書きになる", { screen: "ehon" });

    await app.edit(FIRST_REASON, EDITED, 2);
    await app.saveVersion();
    const books = [];
    for (const [index] of FOUND.entries()) books.push(await bookText(book(index)));
    const copiedBook = await app.copyWith("2冊目をコピー");
    expect(copiedBook === books[1], `1冊ずつのコピーに、確かめたページを含めるはず: ${copiedBook}`);
    const handedOver = books.map((text, index) => `■${index + 1}冊目\n${text}`).join("\n\n");
    const copied = await app.copyWith("コピー");
    expect(copied === handedOver, `全体のコピーは、直した本を見出しつきで並べ、探した結果を入れないはず: ${copied}`);
    await step("ehon › ボタン「コピー」→ 直した本を、確かめたページのリンクと一緒にコピー", { screen: "ehon" });

    const shared = await app.share({ includes: EDITED });
    expect(isDeepStrictEqual(await confirmedLinks(shared), FOUND.map(linkOf)), "共有した内容にも、同じリンクが付くはず");

    await book(0).getByRole("button", { name: "この本を外す", exact: true }).click();
    await app.waitDraft(4);
    expect(await editor.getByRole("group", { name: /^\d冊目$/u }).count() === 1, "外した本はカードごと消えるはず");
    expect(await draftField("1冊目の書名").inputValue() === FOUND[1].title, "残った本の番号を振り直すはず");
    expect(await page.evaluate(() => document.activeElement?.textContent) === "絵本（1冊）", "外した後は、冊数の見出しへフォーカスが移るはず");
    expect(await editor.getByRole("button", { name: "この本を外す", exact: true }).count() === 0, "最後の1冊は外せないはず");
    expect(isDeepStrictEqual(await confirmedLinks(shared), FOUND.map(linkOf)), "下書きから外しても、共有した内容は変わらないはず");
    await expectQuietButtons(expect, editor);
    await step("ehon › ボタン「この本を外す」→ 残りの本に番号を振り直し、最後の1冊は外せない", { screen: "ehon" });

    await editor.getByRole("button", { name: "元に戻す", exact: true }).click();
    await app.waitDraft(5);
    expect(isDeepStrictEqual(await Promise.all(FOUND.map((_found, index) => bookText(book(index)))), books), "外した本を、元の順と内容で戻すはず");
    expect(await page.evaluate(() => document.activeElement?.textContent) === "絵本（2冊）", "戻した後も、冊数の見出しへフォーカスが移るはず");
    await step("ehon › ボタン「元に戻す」→ 外した本が、元の順と内容で戻る", { screen: "ehon" });

    await page.getByRole("link", { name: "園の共有", exact: true }).filter({ visible: true }).first().click();
    await page.getByRole("dialog", { name: "入力内容を破棄しますか？" }).getByRole("button", { name: "破棄して移動", exact: true }).click();
    await page.waitForURL((url) => url.pathname === "/shared");
    await app.copiesFromShare({ button: "絵本ソムリエをコピー", text: handedOver, leavesOut: "探した結果", part: { button: "2冊目をコピー", text: books[1] } });
    await app.revokesShare();

    await app.leavesOtherAppBlank();
    await app.listsOwnRuns(2);
    await app.returnsFromResult({ runId: firstRunId, generated: FOUND[0].title, revision: 2, label: FIRST_REASON, value: EDITED });
  });
}
