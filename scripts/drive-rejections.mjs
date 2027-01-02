import { setImmediate as nextTurn } from "node:timers/promises";
import { describeFailure } from "./drive-checks.mjs";

export function watchUnhandledRejections() {
  const reasons = [];
  const collect = (reason) => { reasons.push(reason); };
  process.on("unhandledRejection", collect);
  return {
    stop: async () => {
      await nextTurn();
      process.off("unhandledRejection", collect);
      return reasons;
    },
  };
}

function describeUnhandled(reasons) {
  return [
    `どこも待っていない失敗（unhandled rejection）が ${reasons.length} 件あった。先に作った waitForResponse などを await する前に別の操作が失敗した、await を忘れた、route の処理の中で失敗した、のどれか:`,
    ...reasons.map(describeFailure),
  ].join("\n\n");
}

export function scenarioOutcome(failure, unhandled) {
  const unreported = unhandled.filter((reason) => failure === null || reason !== failure.error);
  const causes = [
    ...(failure === null ? [] : [describeFailure(failure.error)]),
    ...(unreported.length === 0 ? [] : [describeUnhandled(unreported)]),
  ];
  return causes.length === 0 ? { status: "passed", error: null } : { status: "failed", error: causes.join("\n\n") };
}
