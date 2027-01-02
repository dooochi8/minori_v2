import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire, register } from "node:module";
import test from "node:test";

import { contrastRatio, themeBlocks, tokenValue } from "./helpers/css-tokens.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const { homeWeek } = await import("../apps/client/dist/types/app/home-week/model.js");
const { HomeWeekPanel } = await import("../apps/client/dist/types/app/home-week/components.js");
const { HomeQuickApps } = await import("../apps/client/dist/types/app/home-quick/components.js");

const { homeHistoryView } = await import("../apps/client/dist/types/app/home-history.js");
const { userInitial } = await import("../apps/client/dist/types/app/user-initial.js");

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
const page = (items, nextCursor = null) => ({ organizationId: "org-1", userId: "user-1", items, skippedIds: [], nextCursor });
const SHORT = { exact: "", atLeast: "+", unknown: "?" };
const short = ({ kind, count = "" }) => `${count}${SHORT[kind]}`;
const counts = (week) => week.days.map((day) => short(day.completed));
const panel = (week) => render(createElement(HomeWeekPanel, { view: { kind: "ready", week } }));

test("今週の件数は、日本時間の月曜から数え、完了した結果だけを曜日ごとに入れる", () => {
  const week = homeWeek(page([
    run("2026-12-23T02:00:00.000Z"),
    run("2026-12-22T15:00:00.000Z"),
    run("2026-12-22T14:59:59.999Z"),
    run("2026-12-22T01:00:00.000Z", { status: "failed", settlementStatus: "not_started" }),
    run("2026-12-20T15:00:00.000Z"),
    run("2026-12-20T14:59:59.999Z"),
  ]), WEDNESDAY_NOON_JST);
  assert.deepEqual(counts(week), ["1", "1", "2", "0", "0", "0", "0"]);
  assert.deepEqual(week.days.map((day) => `${day.weekday}${day.timing}`), ["月past", "火past", "水today", "木future", "金future", "土future", "日future"]);
  assert.deepEqual([short(week.total), short(week.today)], ["4", "2"]);
});

test("日曜の終わりは同じ週の最後の日で、月曜の0時から新しい週になる", () => {
  const sunday = page([run("2026-12-21T00:00:00.000Z")]);
  assert.equal(homeWeek(sunday, Date.parse("2026-12-27T14:59:59.999Z")).total.count, 1);
  assert.equal(homeWeek(sunday, Date.parse("2026-12-27T15:00:00.000Z")).total.count, 0);
});

test("履歴の続きが残っていて今週を数え切れないときは、言い切らずに、届いていない日を0件と書かない", () => {
  const reached = homeWeek(page([run("2026-12-23T02:00:00.000Z"), run("2026-12-22T02:00:00.000Z")], "more"), WEDNESDAY_NOON_JST);
  assert.deepEqual([...counts(reached).slice(0, 3), short(reached.total)], ["?", "1+", "1", "2+"]);
  assert.match(panel(reached), /火曜日、1件以上<.*水曜日、1件</u);
  assert.match(panel(reached), /月曜日、数えていません</u);
  const covered = homeWeek(page([run("2026-12-23T02:00:00.000Z"), run("2026-12-20T02:00:00.000Z")], "more"), WEDNESDAY_NOON_JST);
  assert.deepEqual([...counts(covered).slice(0, 3), short(covered.total)], ["0", "0", "1", "1"]);
});

test("ピン留めだけで1ページが埋まったときは、きょうの分も数えたことにしない", () => {
  const week = homeWeek(page([run("2026-12-01T02:00:00.000Z", { pinned: true })], "more"), WEDNESDAY_NOON_JST);
  assert.deepEqual([short(week.total), short(week.today)], ["0+", "?"]);
  assert.match(panel(week), /きょうの分はまだ数えていません/u);
  const partly = homeWeek(page([run("2026-12-23T02:00:00.000Z", { pinned: true })], "more"), WEDNESDAY_NOON_JST);
  assert.match(panel(partly), /きょう \+1以上/u, "ピン留めしていないきょうの分が残っているかもしれない");
});

test("端末の時計が遅れて先の日に件数があっても、合計と読み上げが食い違わない", () => {
  const week = homeWeek(page([run("2026-12-24T02:00:00.000Z")]), WEDNESDAY_NOON_JST);
  assert.equal(short(week.total), "1");
  assert.match(panel(week), /木曜日、1件</u);
});

test("きょう1件でもできると日だまりが明るくなり、昨日までの分だけでは明るくならない", () => {
  assert.match(panel(homeWeek(page([run("2026-12-23T02:00:00.000Z")]), WEDNESDAY_NOON_JST)), /class="home-week" data-lit="true"/u);
  assert.match(panel(homeWeek(page([run("2026-12-22T02:00:00.000Z")]), WEDNESDAY_NOON_JST)), /class="home-week" data-lit="false"/u);
});

test("ログインを確かめ直している間は、今週の件数も最近の結果も失敗と言わない", () => {
  for (const reason of ["unauthorized", "identity_mismatch"]) assert.deepEqual(homeHistoryView({ kind: "error", reason }), { kind: "loading" }, reason);
  assert.equal(homeHistoryView({ kind: "error", reason: "unavailable" }).kind, "error");
});

test("名前の1文字目は、サロゲートペアの漢字でも割らない", () => {
  assert.deepEqual(["𠮷田 花", "佐藤 はるか", "  はな", ""].map(userInitial), ["𠮷", "佐", "は", "M"]);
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
  const html = render(createElement(HomeQuickApps, { apps, ordered: true }));
  assert.match(html, /aria-expanded="false"/u);
  const [shown, more] = html.split('class="home-quick__more"');
  assert.equal(shown.match(/href="\/ai\//gu)?.length, 4);
  assert.match(more, /^[^>]*data-expanded="false"[^>]*inert=""/u);
  assert.equal(more.match(/href="\/ai\//gu)?.length, 4);
  assert.doesNotMatch(render(createElement(HomeQuickApps, { apps: apps.slice(0, 4), ordered: true })), /<button/u);
  assert.equal(render(createElement(HomeQuickApps, { apps: [], ordered: true })), "");
  const waiting = render(createElement(HomeQuickApps, { apps, ordered: false }));
  assert.doesNotMatch(waiting, /href=|<button/u, "お気に入りの順が決まる前に押せると、押す瞬間に別の App へ入れ替わる");
});

const source = (file) => readFile(new URL(`../apps/client/app/${file}`, import.meta.url), "utf8");
const tokens = await source("tokens.css");

test("今週のカードの文字は 4.5:1、輪と灯りは 3:1 を light・dark・system で保つ", () => {
  const { light, darkOverrides, systemOverrides } = themeBlocks(tokens);
  const themes = { light, dark: `${light}\n${darkOverrides}`, system: `${light}\n${systemOverrides}` };
  for (const [name, theme] of Object.entries(themes)) {
    const ratio = (foreground, background) => contrastRatio(tokenValue(theme, foreground), tokenValue(theme, background));
    for (const surface of ["--color-spotlight", "--color-spotlight-glow"]) {
      for (const text of ["--color-spotlight-ink", "--color-spotlight-note"]) assert.ok(ratio(text, surface) >= 4.5, `${name}: ${text} on ${surface} ${ratio(text, surface).toFixed(2)}`);
      for (const part of ["--color-spotlight-ring", "--color-spotlight-sun"]) assert.ok(ratio(part, surface) >= 3, `${name}: ${part} on ${surface} ${ratio(part, surface).toFixed(2)}`);
    }
    assert.ok(ratio("--color-spotlight-sun-ink", "--color-spotlight-sun") >= 4.5, `${name}: 灯った丸の件数`);
    assert.ok(ratio("--color-control-line", "--color-accent-weak") >= 3, `${name}: 「入力画面を開く」の輪郭と面`);
  }
});

test("余白の段階は小さい順に増える", () => {
  const steps = [...tokens.matchAll(/--space-\d+:\s*([\d.]+)rem;/gu)].map((match) => Number(match[1]));
  assert.ok(steps.length >= 6);
  assert.deepEqual(steps, steps.toSorted((first, second) => first - second));
  assert.equal(new Set(steps).size, steps.length);
});
