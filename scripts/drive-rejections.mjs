import { AsyncLocalStorage } from "node:async_hooks";
import { setImmediate as nextTurn } from "node:timers/promises";
import { describeFailure } from "./drive-checks.mjs";

export const REJECTION_GRACE_MS = 35_000;

const currentScenario = new AsyncLocalStorage();
const owners = new WeakMap();

function collect(reason, promise) {
  const rejections = currentScenario.getStore();
  if (rejections === undefined) throw reason;
  owners.set(promise, rejections);
  rejections.add(reason, promise);
}

function settle(promise) {
  owners.get(promise)?.remove(promise);
}

function listenOnce() {
  if (process.listeners("unhandledRejection").includes(collect)) return;
  process.on("unhandledRejection", collect);
  process.on("rejectionHandled", settle);
}

function createRejections(name, graceMs) {
  const unhandled = new Map();
  let finished = false;
  let giveUp = () => undefined;
  return {
    add: (reason, promise) => {
      if (finished) {
        console.error(`失敗: ${name} の結果を書いたあとに、どこも待っていない失敗が届いた:\n${describeFailure(reason)}`);
        process.exitCode = 1;
        return;
      }
      unhandled.set(promise, reason);
      setTimeout(() => {
        if (unhandled.has(promise)) giveUp(new Error(`どこも待っていない失敗のあと ${graceMs}ms たってもシナリオが終わらないので打ち切った`));
      }, graceMs).unref();
    },
    remove: (promise) => unhandled.delete(promise),
    reasons: () => [...unhandled.values()],
    whilePlaying: (playing) => new Promise((resolve, reject) => {
      giveUp = reject;
      Promise.resolve(playing).then(resolve, reject);
    }),
    finish: async () => {
      await nextTurn();
      finished = true;
    },
  };
}

export function collectRejections(name, graceMs, body) {
  listenOnce();
  const rejections = createRejections(name, graceMs);
  return currentScenario.run(rejections, async () => {
    try {
      return await body(rejections);
    } finally {
      await rejections.finish();
    }
  });
}

function describeUnhandled(reasons) {
  const details = reasons.map(describeFailure);
  return [
    `どこも待っていない失敗（unhandled rejection）が ${reasons.length} 件あった: ${details[0].split("\n")[0]}`,
    "先に作った waitForResponse などを await する前に別の操作が失敗した、await を忘れた、route の処理の中で失敗した、などで起きる。",
    ...details,
  ].join("\n\n");
}

export function scenarioOutcome(failure, unhandled) {
  const causes = [
    ...(failure === null ? [] : [describeFailure(failure.error)]),
    ...(unhandled.length === 0 ? [] : [describeUnhandled(unhandled)]),
  ];
  return causes.length === 0 ? { status: "passed", error: null } : { status: "failed", error: causes.join("\n\n") };
}
