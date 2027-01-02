import { inspect } from "node:util";

const PAGE_CHECKS = Object.freeze(["waitForURL", "waitForFunction"]);
const LOCATOR_CHECKS = Object.freeze(["waitFor", "waitForFunction"]);
const PAGE_ACTIONS = Object.freeze(["goto", "reload", "goBack", "goForward", "setViewportSize", "setContent", "emulateMedia", "click", "dblclick", "tap", "hover", "dragAndDrop", "focus", "fill", "type", "press", "check", "uncheck", "setChecked", "selectOption", "setInputFiles", "dispatchEvent"]);
const LOCATOR_ACTIONS = Object.freeze(["click", "dblclick", "tap", "hover", "dragTo", "drop", "focus", "blur", "fill", "type", "pressSequentially", "press", "check", "uncheck", "setChecked", "selectOption", "selectText", "setInputFiles", "clear", "dispatchEvent"]);
const KEYBOARD_ACTIONS = Object.freeze(["down", "up", "press", "type", "insertText"]);
const MOUSE_ACTIONS = Object.freeze(["click", "dblclick", "down", "up", "move", "wheel"]);
const TOUCHSCREEN_ACTIONS = Object.freeze(["tap"]);

export const COUNTED_CHECKS = Object.freeze({ page: PAGE_CHECKS, locator: LOCATOR_CHECKS });
export const COUNTED_ACTIONS = Object.freeze({ page: PAGE_ACTIONS, locator: LOCATOR_ACTIONS, keyboard: KEYBOARD_ACTIONS, mouse: MOUSE_ACTIONS, touchscreen: TOUCHSCREEN_ACTIONS });

function createLedger() {
  let total = 0;
  let settled = 0;
  let lastAction = 0;
  let actions = 0;
  const softFailures = [];
  return {
    actionCount() {
      return actions;
    },
    countIfNoActionSince(startedAt) {
      if (startedAt === actions) total += 1;
    },
    act() {
      actions += 1;
      lastAction = total;
    },
    expect(condition, message) {
      total += 1;
      if (!condition) throw new Error(message);
    },
    expectNoProblems(label, problems) {
      total += 1;
      softFailures.push(...problems.map((problem) => `${label}: ${problem}`));
    },
    settle(stepName) {
      const checks = total - Math.max(settled, lastAction);
      settled = total;
      if (checks <= 0) {
        throw new Error(`step「${stepName}」の前に、この画面を確かめた判定が1つもない。最後の操作（goto・click・fill・keyboard・mouse・setViewportSize など）の後に、expect、expectNoProblems、locator.waitFor()、page.waitForURL()、page.waitForFunction() のどれかで step で残す状態を確かめてから撮る。条件分岐で判定が飛ばされた場合、待ちが失敗して握りつぶされた場合、操作より前に始めた待ちも数えない（HIRANO-707）。`);
      }
      return checks;
    },
    softFailureSummary() {
      return softFailures.length === 0 ? null : `あとでまとめて確かめた判定のうち ${softFailures.length} 件が成り立たなかった:\n${softFailures.join("\n")}`;
    },
  };
}

function wrapMethods(target, methods, wrap) {
  const originals = methods.map((method) => {
    if (typeof target[method] !== "function") throw new Error(`判定を数えるために差し替える ${method} が見つからない。Playwright の API が変わったら drive-checks.mjs の一覧を直す`);
    return [method, target[method], Object.prototype.hasOwnProperty.call(target, method)];
  });
  for (const [method, original] of originals) target[method] = wrap(original);
  return () => {
    for (const [method, original, own] of originals) {
      if (own) target[method] = original;
      else delete target[method];
    }
  };
}

function countedOnSuccess(ledger, belongs) {
  return (original) => function countedCheck(...args) {
    const startedAt = ledger.actionCount();
    return Promise.resolve(original.apply(this, args)).then((value) => {
      if (belongs(this)) ledger.countIfNoActionSince(startedAt);
      return value;
    });
  };
}

function markedAsAction(ledger, belongs) {
  return (original) => function markedAction(...args) {
    if (belongs(this)) ledger.act();
    return original.apply(this, args);
  };
}

function countPageChecks(page, ledger) {
  const locatorPrototype = Object.getPrototypeOf(page.locator("body"));
  const always = () => true;
  const onThisPage = (locator) => locator.page() === page;
  const replacements = [
    [page, PAGE_CHECKS, countedOnSuccess(ledger, always)],
    [page, PAGE_ACTIONS, markedAsAction(ledger, always)],
    [locatorPrototype, LOCATOR_CHECKS, countedOnSuccess(ledger, onThisPage)],
    [locatorPrototype, LOCATOR_ACTIONS, markedAsAction(ledger, onThisPage)],
    [page.keyboard, KEYBOARD_ACTIONS, markedAsAction(ledger, always)],
    [page.mouse, MOUSE_ACTIONS, markedAsAction(ledger, always)],
    [page.touchscreen, TOUCHSCREEN_ACTIONS, markedAsAction(ledger, always)],
  ];
  const restores = [];
  const restoreAll = () => {
    for (const restore of restores.reverse()) restore();
  };
  try {
    for (const [target, methods, wrap] of replacements) restores.push(wrapMethods(target, methods, wrap));
  } catch (error) {
    restoreAll();
    throw error;
  }
  return restoreAll;
}

export function describeFailure(error) {
  return error instanceof Error ? error.stack ?? error.message : typeof error === "string" ? error : inspect(error);
}

export async function playScenario(page, { capture, run }) {
  const ledger = createLedger();
  const restore = countPageChecks(page, ledger);
  const step = (name, options) => capture(name, options, ledger.settle(name));
  let outcome = { failed: false };
  try {
    await run({ step, expect: ledger.expect, expectNoProblems: ledger.expectNoProblems });
  } catch (error) {
    outcome = { failed: true, error };
  } finally {
    restore();
  }
  const summary = ledger.softFailureSummary();
  if (outcome.failed && summary !== null) throw new Error(`${describeFailure(outcome.error)}\n\n${summary}`, { cause: outcome.error });
  if (outcome.failed) throw outcome.error;
  if (summary !== null) throw new Error(summary);
}
