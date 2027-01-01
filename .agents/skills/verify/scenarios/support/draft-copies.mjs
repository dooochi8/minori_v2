const BEFORE_COPY = "コピーする前の文字";

export function draftCopies({ page, step, expect, editor }) {
  const copiedAfter = async (press) => {
    await page.evaluate((text) => navigator.clipboard.writeText(text), BEFORE_COPY);
    await press();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    expect(text !== BEFORE_COPY, "コピーの操作がクリップボードに何も書いていない");
    return text;
  };

  return {
    async copyWith(button) {
      const copy = editor.getByRole("button", { name: button, exact: true });
      return copiedAfter(async () => {
        await copy.click();
        await copy.locator(".jelly-done-mark[data-done]").waitFor();
      });
    },

    async copiesFromShare({ button, copied = button, text, leavesOut = null, part = null }) {
      await page.getByRole("link", { name: "園の共有", exact: true }).filter({ visible: true }).first().click();
      await page.getByRole("list", { name: "園の共有一覧" }).getByRole("link").first().click();
      await page.waitForURL((url) => url.pathname.startsWith("/shared/"));
      const pressCopy = (pressed, announced) => copiedAfter(async () => {
        await page.getByRole("button", { name: pressed, exact: true }).click();
        await page.getByText(`${announced}しました。`, { exact: true }).waitFor();
      });
      if (part !== null) {
        const copiedPart = await pressCopy(part.button, part.button);
        expect(copiedPart === part.text, `共有からの「${part.button}」は、下書きの同じ部分のコピーと同じ文になるはず: ${copiedPart}`);
      }
      const copiedShare = await pressCopy(button, copied);
      expect(copiedShare === text, `共有からの「${button}」は、${leavesOut === null ? "全部の項目が" : `${leavesOut}を入れずに`}下書きのコピーと同じ文になるはず: ${copiedShare}`);
      await step(`shared-artifact › ボタン「${button}」→ ${leavesOut === null ? "全部の項目を" : `${leavesOut}を入れずに`}コピー`, { screen: "shared-artifact" });
    },

    async revokesShare() {
      await page.getByRole("button", { name: "共有を解除", exact: true }).click();
      await page.getByRole("button", { name: "解除する", exact: true }).click();
      await page.getByRole("heading", { name: "共有を解除しました", exact: true }).waitFor();
    },
  };
}
