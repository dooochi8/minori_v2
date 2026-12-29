export const feature = "auth";
export const screens = ["legal"];

const WIDTHS = Object.freeze([{ width: 320, height: 640 }, { width: 390, height: 844 }, { width: 1280, height: 900 }]);
const EXPECTED = Object.freeze([
  {
    path: "/legal/terms",
    title: "利用規約",
    sections: [
      { heading: "第10条（利用枠と料金）", sentences: ["その事業者から園に請求されます（第11条）", "文章の作成は止めません", "請求額がこの額に収まることは保証しません"] },
      { heading: "第11条（園が契約する AI 事業者と API キー）", sentences: ["園が自分で AI 事業者（文章は Anthropic、画像は Google）と契約し", "削除は取り消せません", "登録した人が園を離れても、キーは園に残り、使われ続けます"] },
    ],
  },
  {
    path: "/legal/privacy",
    title: "プライバシーポリシー",
    sections: [
      { heading: "4. 外部の事業者に送る情報", sentences: ["AI 事業者（Google と Anthropic）と契約するのは園です", "園の API キー"] },
      { heading: "7. 保存する期間", sentences: ["差し替えるか削除するまで", "API キーはすぐに削除し、取り消せません"] },
      { heading: "8. 安全管理", sentences: ["鍵を管理する運営者は、仕組みの上ではキーを読める立場にあります"] },
    ],
  },
]);

export default async function legalAiContract({ page, step, expect }) {
  for (const { path, title, sections } of EXPECTED) {
    for (const viewport of WIDTHS) {
      await page.setViewportSize(viewport);
      await page.goto(path);
      await page.getByRole("heading", { level: 1, name: title, exact: true }).waitFor();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow <= 0, `${path}（幅${viewport.width}px）が横に ${overflow}px はみ出す`);
      for (const { heading, sentences } of sections) {
        const section = page.locator("section").filter({ has: page.getByRole("heading", { level: 2, name: heading, exact: true }) });
        const shown = await section.innerText();
        for (const sentence of sentences) expect(shown.includes(sentence), `${path} の「${heading}」に「${sentence}」が無い`);
      }
      if (viewport.width === 390) await step(`legal › ${title}（園が AI 事業者と契約する形の条・項）`, { screen: "legal" });
    }
  }
}
