const PAIR_WIDTHS = [1280, 1000, 800];

export async function misalignedPairs(page, pairs) {
  const original = page.viewportSize();
  const problems = [];
  for (const width of PAIR_WIDTHS) {
    await page.setViewportSize({ width, height: original.height });
    for (const pair of pairs) {
      const [left, right] = await Promise.all(pair.map((selector) => page.locator(selector).boundingBox()));
      const sideBySide = right.x >= left.x + left.width;
      if (sideBySide && (Math.abs(left.y - right.y) > 1 || Math.abs(left.height - right.height) > 1)) problems.push(`幅${width} ${pair.join(" と ")}: 上端 ${left.y} と ${right.y}、高さ ${left.height} と ${right.height}`);
    }
  }
  await page.setViewportSize(original);
  return problems;
}
