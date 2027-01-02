import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire, register } from "node:module";
import test from "node:test";

import { cssRules, declarations } from "./helpers/css-rules.mjs";
import { contrastRatio, themeBlocks, tokenValue } from "./helpers/css-tokens.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const { homeWeek } = await import("../apps/client/dist/types/app/home-week/model.js");
const { HomeWeekPanel } = await import("../apps/client/dist/types/app/home-week/components.js");
const { HomeQuickApps } = await import("../apps/client/dist/types/app/home-quick/components.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = clientRequire("react");
const { renderToStaticMarkup } = clientRequire("react-dom/server");
const { MemoryRouter } = clientRequire("react-router");
const render = (element) => renderToStaticMarkup(createElement(MemoryRouter, null, element));

const WEDNESDAY_NOON_JST = Date.parse("2026-12-23T03:00:00.000Z");
const run = (updatedAt, overrides = {}) => ({
  runId: updatedAt, organizationId: "org-1", userId: "user-1", featureId: "mail", title: null, status: "succeeded", settlementStatus: "settled",
  resultReference: null, summary: null, updatedAt, pinned: false, archived: false, resultAvailable: false, ...overrides,
});
const page = (items, nextCursor = null) => ({ organizationId: "org-1", userId: "user-1", items, nextCursor });
const counts = (week) => week.days.map((day) => day.completed);

test("今週の件数は、日本時間の月曜から数え、完了した結果だけを曜日ごとに入れる", () => {
  const week = homeWeek(page([
    run("2026-12-23T02:00:00.000Z"),
    run("2026-12-22T15:00:00.000Z"),
    run("2026-12-22T14:59:59.999Z"),
    run("2026-12-22T01:00:00.000Z", { status: "failed", settlementStatus: "not_started" }),
    run("2026-12-20T15:00:00.000Z"),
    run("2026-12-20T14:59:59.999Z"),
  ]), WEDNESDAY_NOON_JST);
  assert.deepEqual(counts(week), [1, 1, 2, 0, 0, 0, 0]);
  assert.deepEqual(week.days.map((day) => `${day.weekday}${day.timing}`), ["月past", "火past", "水today", "木future", "金future", "土future", "日future"]);
  assert.deepEqual([week.total, week.today, week.atLeast], [4, 2, false]);
});

test("日曜の終わりは同じ週の最後の日で、月曜の0時から新しい週になる", () => {
  const sunday = page([run("2026-12-21T00:00:00.000Z")]);
  assert.equal(homeWeek(sunday, Date.parse("2026-12-27T14:59:59.999Z")).total, 1);
  assert.equal(homeWeek(sunday, Date.parse("2026-12-27T15:00:00.000Z")).total, 0);
});

test("履歴の続きが残っていて今週を数え切れないときは、言い切らずに、届いていない日を0件と書かない", () => {
  const reached = homeWeek(page([run("2026-12-23T02:00:00.000Z"), run("2026-12-22T02:00:00.000Z")], "more"), WEDNESDAY_NOON_JST);
  assert.deepEqual(counts(reached).slice(0, 3), [null, 1, 1]);
  assert.equal(reached.atLeast, true);
  const covered = homeWeek(page([run("2026-12-23T02:00:00.000Z"), run("2026-12-20T02:00:00.000Z")], "more"), WEDNESDAY_NOON_JST);
  assert.deepEqual(counts(covered).slice(0, 3), [0, 0, 1]);
  assert.equal(covered.atLeast, false);
});

test("ピン留めだけで1ページが埋まったときは、きょうの分も数えたことにしない", () => {
  const week = homeWeek(page([run("2026-12-01T02:00:00.000Z", { pinned: true })], "more"), WEDNESDAY_NOON_JST);
  assert.deepEqual([week.total, week.today, week.atLeast], [0, null, true]);
  assert.match(render(createElement(HomeWeekPanel, { view: { kind: "ready", week } })), /きょうの分はまだ数えていません/u);
});

test("今週のカードは、件数と曜日を読み上げ、数えられないときは0件と書かない", () => {
  const week = homeWeek(page([run("2026-12-23T02:00:00.000Z")]), WEDNESDAY_NOON_JST);
  const html = render(createElement(HomeWeekPanel, { view: { kind: "ready", week } }));
  assert.match(html, /<section[^>]*aria-labelledby="home-week-title"/u);
  assert.match(html, /aria-current="date".*?<span class="sr-only">水曜日、1件<\/span>/u);
  assert.match(html, /<span class="sr-only">火曜日、0件<\/span>/u);
  assert.match(html, /<span class="sr-only">木曜日、これから<\/span>/u);
  for (const kind of ["loading", "error"]) {
    const waiting = render(createElement(HomeWeekPanel, { view: { kind } }));
    assert.doesNotMatch(waiting, /[0-9]+<\/span><span class="home-week__unit"|[0-9]件/u, kind);
    assert.match(waiting, /<ol class="home-week__days" aria-hidden="true">/u, kind);
  }
});

const app = (index) => ({ id: "mail", name: `App${index}`, href: `/ai/app-${index}` });

test("「すぐ使う」は4つを出し、残り4つは「もっと見る」で開くまで触れない。開くものがなければボタンを出さない", () => {
  const apps = Array.from({ length: 10 }, (_, index) => app(index)).map((entry, index) => ({ ...entry, id: ["mail", "seisaku", "nurie", "illust", "youroku", "geki", "otayori", "denwa", "hiyari", "asobi"][index] }));
  const html = render(createElement(HomeQuickApps, { apps }));
  assert.match(html, /aria-expanded="false"/u);
  const [shown, more] = html.split('class="home-quick__more"');
  assert.equal(shown.match(/href="\/ai\//gu)?.length, 4);
  assert.match(more, /^[^>]*data-expanded="false"[^>]*inert=""/u);
  assert.equal(more.match(/href="\/ai\//gu)?.length, 4);
  assert.doesNotMatch(render(createElement(HomeQuickApps, { apps: apps.slice(0, 4) })), /<button/u);
  assert.equal(render(createElement(HomeQuickApps, { apps: [] })), "");
});

const source = (file) => readFile(new URL(`../apps/client/app/${file}`, import.meta.url), "utf8");
const tokens = await source("tokens.css");

test("今週のカードの文字は 4.5:1、輪と灯りは 3:1 を light・dark・system で保つ", () => {
  const { light, darkOverrides, systemOverrides } = themeBlocks(tokens);
  const themes = { light, dark: `${light}\n${darkOverrides}`, system: `${light}\n${systemOverrides}` };
  for (const [name, theme] of Object.entries(themes)) {
    const ratio = (foreground, background) => contrastRatio(tokenValue(theme, foreground), tokenValue(theme, background));
    for (const surface of ["--color-hero", "--color-hero-glow"]) {
      for (const text of ["--color-hero-ink", "--color-hero-note"]) assert.ok(ratio(text, surface) >= 4.5, `${name}: ${text} on ${surface} ${ratio(text, surface).toFixed(2)}`);
      for (const part of ["--color-hero-ring", "--color-hero-sun"]) assert.ok(ratio(part, surface) >= 3, `${name}: ${part} on ${surface} ${ratio(part, surface).toFixed(2)}`);
    }
    assert.ok(ratio("--color-hero-sun-ink", "--color-hero-sun") >= 4.5, `${name}: 灯った丸の件数`);
    assert.ok(ratio("--color-control-line", "--color-accent-weak") >= 3, `${name}: 「入力画面を開く」の輪郭と面`);
  }
});

const SPACING = /^(?:margin|padding|gap|row-gap|column-gap)(?:-|$)|^font-size$/u;
const RAW_LENGTH = /(?<![\w.-])(?:\d*\.)?\d*[1-9]\d*(?:rem|em|px)\b/u;

function rawSpacing(css) {
  return cssRules(css).flatMap(({ selectors, body }) => declarations(body)
    .filter(([property, value]) => SPACING.test(property) && RAW_LENGTH.test(value))
    .map(([property, value]) => `${selectors.join(", ")} { ${property}: ${value} }`));
}

test("ホームの新しい部品は、余白と文字の大きさを段階のトークンだけで書く", async () => {
  for (const file of ["home-week/styles.css", "home-quick/styles.css"]) assert.deepEqual(rawSpacing(await source(file)), [], file);
  assert.deepEqual(rawSpacing(".a { padding: 0 var(--space-2); gap: 0.35rem; } .b { font-size: 13px; }"), [".a { gap: 0.35rem }", ".b { font-size: 13px }"]);
});

test("余白の段階は小さい順に増える", () => {
  const steps = [...tokens.matchAll(/--space-\d+:\s*([\d.]+)rem;/gu)].map((match) => Number(match[1]));
  assert.ok(steps.length >= 6);
  assert.deepEqual(steps, steps.toSorted((first, second) => first - second));
  assert.equal(new Set(steps).size, steps.length);
});
