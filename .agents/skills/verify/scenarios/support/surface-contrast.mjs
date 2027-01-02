import { contrastRatio } from "./contrast.mjs";

const HIDE_TEXT = (selector) => `${selector}, ${selector} * { color: transparent !important; text-decoration-color: transparent !important; } .app-nav, .skip-link { visibility: hidden !important; }`;

async function textLines(surface) {
  return surface.evaluate((root) => {
    const origin = root.getBoundingClientRect();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const lines = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const text = node.data.trim();
      if (text === "" || node.parentElement.closest(".sr-only")) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const box of range.getClientRects()) {
        lines.push({ text, color: getComputedStyle(node.parentElement).color, x: box.left - origin.left, y: box.top - origin.top, width: box.width, height: box.height });
      }
    }
    return lines;
  });
}

async function extremePixels(page, png, lines) {
  return page.evaluate(async ({ source, boxes }) => {
    const bytes = Uint8Array.from(atob(source), (character) => character.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d");
    context.drawImage(bitmap, 0, 0);
    return boxes.map(({ x, y, width, height }) => {
      const { data } = context.getImageData(Math.floor(x), Math.floor(y), Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(height)));
      const seen = new Set();
      for (let index = 0; index < data.length; index += 4) seen.add(`rgb(${data[index]}, ${data[index + 1]}, ${data[index + 2]})`);
      return [...seen];
    });
  }, { source: png.toString("base64"), boxes: lines });
}

export async function lowestTextContrast(page, selector) {
  const surface = page.locator(selector);
  const lines = await textLines(surface);
  if (lines.length === 0) throw new Error(`${selector} に文字がない`);
  const hidden = await page.addStyleTag({ content: HIDE_TEXT(selector) });
  const png = await surface.screenshot({ scale: "css" }).finally(() => hidden.evaluate((style) => style.remove()));
  const pixels = await extremePixels(page, png, lines);
  return lines
    .map(({ text, color }, index) => ({ text, ratio: Math.min(...pixels[index].map((pixel) => contrastRatio(color, pixel))) }))
    .toSorted((first, second) => first.ratio - second.ratio)[0];
}
