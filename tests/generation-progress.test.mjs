import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

register(new URL("./helpers/ignore-css.mjs", import.meta.url));
register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
const { GenerationProgress } = await import("../apps/client/dist/types/app/generation-progress.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = clientRequire("react");
const { renderToStaticMarkup } = clientRequire("react-dom/server");

function render(...readings) {
  const now = () => readings.length > 1 ? readings.shift() : readings[0];
  return renderToStaticMarkup(createElement(GenerationProgress, { making: "text", reveal: false, now }));
}

function elapsed(markup) {
  return markup.match(/<span class="generation-progress__elapsed" aria-hidden="true">([^<]*)<\/span>/u)?.[1];
}

test("生成中の表示は、文字と経過秒を出し、毎秒変わる秒は読み上げから外して通知にもしない", () => {
  const markup = render(1_000);
  assert.match(markup, />下書きを作っています</u);
  assert.equal(elapsed(markup), "0秒");
  assert.doesNotMatch(markup, /role=|aria-live/u);
});

test("経過秒は表示を始めた時刻からの実際の時間で数え、タイマーが間引かれても遅れない", () => {
  assert.equal(elapsed(render(1_000, 1_999)), "0秒");
  assert.equal(elapsed(render(1_000, 2_000)), "1秒");
  assert.equal(elapsed(render(1_000, 301_400)), "300秒");
  assert.equal(elapsed(render(1_000, 900)), "0秒");
});

const { textRunGenerating } = await import("../apps/client/dist/types/app/text-generation/submission.js");
const { imageRunGenerating } = await import("../apps/client/dist/types/app/image-generation/model.js");

const run = (status) => ({ runId: "run-1", status });

test("「作っています」を出すのは、送信中と受付済みで終わっていない実行だけ", () => {
  const textGenerating = [
    [{ kind: "submitting", delivery: "first" }, true],
    [{ kind: "ready", run: run("queued") }, true],
    [{ kind: "ready", run: run("streaming") }, true],
    [{ kind: "ready", run: run("succeeded"), submission: { kind: "submitting", delivery: "first" } }, true],
    [{ kind: "ready", run: run("succeeded") }, false],
    [{ kind: "ready", run: run("failed") }, false],
    [{ kind: "acceptance_unknown" }, false],
    [{ kind: "loading", justAccepted: false }, false],
    [{ kind: "loading", justAccepted: true }, true],
    [{ kind: "idle" }, false],
  ];
  for (const [state, expected] of textGenerating) assert.equal(textRunGenerating(state), expected, JSON.stringify(state));
  const imageGenerating = [
    [{ kind: "submitting" }, true],
    [{ kind: "ready", run: run("running"), observing: true }, true],
    [{ kind: "ready", run: run("succeeded"), observing: false }, false],
    [{ kind: "loading", runId: "run-1", justAccepted: false }, false],
    [{ kind: "loading", runId: "run-1", justAccepted: true }, true],
    [{ kind: "unknown", runId: null }, false],
    [{ kind: "idle" }, false],
  ];
  for (const [state, expected] of imageGenerating) assert.equal(imageRunGenerating(state), expected, JSON.stringify(state));
});
