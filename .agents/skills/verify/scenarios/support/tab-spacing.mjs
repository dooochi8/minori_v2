const BALANCE_PX = 2;
const LEVEL_PX = 0.5;

export async function tabSpacing(navigation) {
  return navigation.getByRole("link").evaluateAll((links) => links.map((link) => {
    const label = link.querySelector(".bottom-navigation__label");
    const bar = link.closest("nav").getBoundingClientRect();
    const text = document.createRange();
    text.selectNodeContents(label);
    const lineHeight = Number.parseFloat(getComputedStyle(label).lineHeight);
    const middles = [...text.getClientRects()].map(({ top, height }) => top + height / 2);
    return {
      name: link.textContent,
      lines: Math.round((Math.max(...middles) - Math.min(...middles)) / lineHeight) + 1,
      above: link.querySelector("svg").getBoundingClientRect().top - bar.top,
      below: bar.bottom - Math.max(...middles) - lineHeight / 2,
    };
  }));
}

function unevenIcons(tabs) {
  const [first] = tabs;
  return tabs
    .filter(({ above }) => !(Math.abs(above - first.above) <= LEVEL_PX))
    .map(({ name, above }) => `${name} のアイコンの高さが ${first.name} と ${(above - first.above).toFixed(1)}px 違う`);
}

export function tabBalanceProblems(tabs) {
  if (tabs.length === 0) return ["ナビの項目がない"];
  return [
    ...unevenIcons(tabs),
    ...tabs
      .filter(({ above, below }) => !(Math.abs(above - below) <= BALANCE_PX))
      .map(({ name, above, below }) => `${name} の上の空き ${above.toFixed(1)}px と下の空き ${below.toFixed(1)}px がそろわない`),
  ];
}

export function tabWrapProblems(tabs) {
  const counts = new Set(tabs.map(({ lines }) => lines));
  if (!counts.has(1) || !counts.has(2)) return [`1行と2行の名前が混ざらず、アイコンの高さを確かめられない: ${JSON.stringify(tabs)}`];
  return [
    ...unevenIcons(tabs),
    ...tabs.filter(({ below }) => !(below >= 0)).map(({ name, below }) => `${name} の文字がタブバーの下へ ${(-below).toFixed(1)}px 出る`),
  ];
}
