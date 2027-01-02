export async function expectQuietButtons(expect, editor) {
  const loud = await editor.getByRole("button").evaluateAll((buttons) => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.color = "var(--color-accent)";
    const filled = getComputedStyle(probe).color;
    probe.remove();
    return buttons
      .filter((button) => !button.disabled && getComputedStyle(button).backgroundColor === filled)
      .map((button) => `「${button.textContent}」（高さ ${button.offsetHeight}px）`);
  });
  expect(loud.length === 0, `下書きの中のボタンが、主ボタンと同じ濃い塗りになっている: ${loud.join("、")}`);
}
