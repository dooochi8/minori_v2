import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const { RunDetailView } = await import("../apps/client/dist/types/app/ai-results/components.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = clientRequire("react");
const { renderToStaticMarkup } = clientRequire("react-dom/server");
const { MemoryRouter } = clientRequire("react-router");

const textResult = { reference: "result-1", content: JSON.stringify({ subject: "園庭開放のお知らせ", body: "本文" }) };
const baseRun = {
  runId: "run-1",
  organizationId: "org-1",
  userId: "user-1",
  featureId: "mail",
  status: "succeeded",
  settlementStatus: "settled",
  result: textResult,
  outcome: { kind: "completed", code: null },
  artifactIds: [],
};

function render(run, { observing = false, onRefresh = () => undefined } = {}) {
  return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(RunDetailView, {
    run, observing, onRefresh, context: null,
  })));
}

const REFRESH_BUTTON = /<button[^>]*>最新の状態を取得する<\/button>/u;

test("成功して精算確認待ちのテキスト結果は、確認待ちの案内と一緒に本文を表示する", () => {
  const html = render({ ...baseRun, settlementStatus: "reconciliation_pending" });
  assert.match(html, /精算確認待ち/u);
  assert.match(html, /結果本文/u);
  assert.match(html, /園庭開放のお知らせ/u);
  assert.doesNotMatch(html, /実行の成否が確認できていません/u);
});

test("成功前の精算確認待ちは本文を出さず、成否の確認待ちを伝える", () => {
  const html = render({ ...baseRun, status: "running", settlementStatus: "reconciliation_pending", result: null, outcome: null });
  assert.match(html, /実行の成否が確認できていません/u);
  assert.doesNotMatch(html, /結果本文/u);
});

test("精算済みの成功結果には再取得の操作を出さない", () => {
  assert.doesNotMatch(render(baseRun), REFRESH_BUTTON);
});

test("自動の状態確認を続けている間は再取得の操作を出さない", () => {
  const html = render({ ...baseRun, status: "running", settlementStatus: "not_started", result: null, outcome: null }, { observing: true });
  assert.doesNotMatch(html, REFRESH_BUTTON);
  assert.match(html, /結果が確定すると自動で表示します/u);
});

for (const status of ["queued", "running", "streaming"]) {
  test(`自動の状態確認が終わった ${status} の実行は、自動表示をうたわず再取得の操作を出す`, () => {
    const html = render({ ...baseRun, status, settlementStatus: "not_started", result: null, outcome: null });
    assert.match(html, REFRESH_BUTTON);
    assert.match(html, /自動の確認を終えました/u);
    assert.doesNotMatch(html, /自動で表示します/u);
  });
}

test("精算確認待ちの実行は、状態の再確認を求めるときに再取得の操作を出す", () => {
  const pending = render({ ...baseRun, status: "running", settlementStatus: "reconciliation_pending", result: null, outcome: null });
  assert.match(pending, REFRESH_BUTTON);
  const succeeded = render({ ...baseRun, settlementStatus: "reconciliation_pending" });
  assert.match(succeeded, REFRESH_BUTTON);
});

test("再取得の操作は渡された onRefresh を呼ぶ", () => {
  let called = 0;
  const element = createElement(RunDetailView, {
    run: { ...baseRun, status: "running", settlementStatus: "not_started", result: null, outcome: null },
    observing: false,
    onRefresh: () => { called += 1; },
    context: null,
  });
  const button = findRefreshButton(element);
  button.props.onClick();
  assert.equal(called, 1);
});

function findRefreshButton(node) {
  const queue = [node];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === null || current === undefined || typeof current !== "object") continue;
    if (Array.isArray(current)) { queue.push(...current); continue; }
    if (current.type === "button" && current.props?.children === "最新の状態を取得する") return current;
    if (typeof current.type === "function") { queue.push(current.type(current.props)); continue; }
    queue.push(current.props?.children);
  }
  throw new Error("再取得の操作が見つからない");
}
