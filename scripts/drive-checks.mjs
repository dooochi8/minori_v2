const PAGE_CHECKS = Object.freeze(["waitForURL", "waitForFunction"]);
const LOCATOR_CHECKS = Object.freeze(["waitFor"]);
const PAGE_ACTIONS = Object.freeze(["goto", "reload", "goBack", "goForward", "setViewportSize"]);
const LOCATOR_ACTIONS = Object.freeze(["click", "dblclick", "tap", "hover", "dragTo", "focus", "fill", "type", "pressSequentially", "press", "check", "uncheck", "setChecked", "selectOption", "setInputFiles", "clear", "dispatchEvent"]);
const KEYBOARD_ACTIONS = Object.freeze(["down", "up", "press", "type", "insertText"]);
const MOUSE_ACTIONS = Object.freeze(["click", "dblclick", "down", "up", "move", "wheel"]);

export const COUNTED_CHECKS = Object.freeze({ page: PAGE_CHECKS, locator: LOCATOR_CHECKS });
export const COUNTED_ACTIONS = Object.freeze({ page: PAGE_ACTIONS, locator: LOCATOR_ACTIONS, keyboard: KEYBOARD_ACTIONS, mouse: MOUSE_ACTIONS });

function createLedger() {
  let total = 0;
  let settled = 0;
  let lastAction = 0;
  const softFailures = [];
  return {
    count() {
      total += 1;
    },
    act() {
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
        throw new Error(`step「${stepName}」の前に、この画面を確かめた判定が1つもない。最後の操作（goto・click・fill・keyboard・mouse・setViewportSize など）の後に、expect、expectNoProblems、locator.waitFor()、page.waitForURL()、page.waitForFunction() のどれかで step で残す状態を確かめてから撮る。条件分岐で判定が飛ばされた場合や、待ちが失敗して握りつぶされた場合も数えない（HIRANO-707）。`);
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
    return [method, target[method]];
  });
  for (const [method, original] of originals) target[method] = wrap(original);
  return () => {
    for (const [method, original] of originals) target[method] = original;
  };
}

function countedOnSuccess(ledger) {
  return (original) => function countedCheck(...args) {
    return Promise.resolve(original.apply(this, args)).then((value) => {
      ledger.count();
      return value;
    });
  };
}

function markedAsAction(ledger) {
  return (original) => function markedAction(...args) {
    ledger.act();
    return original.apply(this, args);
  };
}

function countPageChecks(page, ledger) {
  const locatorPrototype = Object.getPrototypeOf(page.locator("body"));
  const replacements = [
    [page, PAGE_CHECKS, countedOnSuccess(ledger)],
    [page, PAGE_ACTIONS, markedAsAction(ledger)],
    [locatorPrototype, LOCATOR_CHECKS, countedOnSuccess(ledger)],
    [locatorPrototype, LOCATOR_ACTIONS, markedAsAction(ledger)],
    [page.keyboard, KEYBOARD_ACTIONS, markedAsAction(ledger)],
    [page.mouse, MOUSE_ACTIONS, markedAsAction(ledger)],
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

function describeFailure(error) {
  return error instanceof Error ? error.stack ?? error.message : String(error);
}

export async function playScenario(page, { capture, run }) {
  const ledger = createLedger();
  const restore = countPageChecks(page, ledger);
  const step = (name, options) => capture(name, options, ledger.settle(name));
  let failure = null;
  try {
    await run({ step, expect: ledger.expect, expectNoProblems: ledger.expectNoProblems });
  } catch (error) {
    failure = error;
  } finally {
    restore();
  }
  const summary = ledger.softFailureSummary();
  if (failure !== null && summary !== null) throw new Error(`${describeFailure(failure)}\n\n${summary}`, { cause: failure });
  if (failure !== null) throw failure;
  if (summary !== null) throw new Error(summary);
}
