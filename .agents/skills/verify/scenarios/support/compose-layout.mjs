const TWO_COLUMN_MIN_REM = 60;

export function composeColumns(page) {
  return page.locator(".compose-page").first().evaluate((element, minimumRem) => {
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    return element.clientWidth >= minimumRem * rem ? "two" : "one";
  }, TWO_COLUMN_MIN_REM);
}
