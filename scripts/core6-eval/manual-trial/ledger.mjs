import { closeSync, fsyncSync, openSync, truncateSync, writeSync } from "node:fs";
import { isRecord } from "../../../packages/contracts/src/record.ts";
import { optionalInput, unreadableInput } from "../../cli-input.mjs";
import { TrialError, TrialStop } from "./trial-error.mjs";

const LABEL = "呼び出しの台帳";
const NEWLINE = 0x0a;
const UNSENT = Object.freeze({ status: "open", settledMicros: 0, reservedMicros: 0 });
const SKIPPED = Object.freeze({ outcome: "skipped" });

const spentOn = ({ settledMicros, reservedMicros }) => settledMicros + reservedMicros;
const isAmount = (value) => Number.isSafeInteger(value) && value >= 0;

const TRANSITIONS = {
  started: {
    from: "open",
    isValid: ({ boundMicros }) => isAmount(boundMicros),
    next: (call, { boundMicros }) => ({ status: "pending", settledMicros: call.settledMicros, reservedMicros: boundMicros }),
  },
  settled: {
    from: "pending",
    isValid: ({ outcome, costMicros }) => ["succeeded", "failed", "rejected"].includes(outcome) && isAmount(costMicros),
    next: (call, result) => ({
      status: result.outcome === "rejected" ? "open" : "done", settledMicros: call.settledMicros + result.costMicros, reservedMicros: 0, result,
    }),
  },
  retried: {
    from: "pending",
    isValid: () => true,
    next: (call) => ({ status: "open", settledMicros: spentOn(call), reservedMicros: 0 }),
  },
  skipped: {
    from: "pending",
    isValid: () => true,
    next: (call) => ({ status: "done", settledMicros: spentOn(call), reservedMicros: 0, result: SKIPPED }),
  },
};

function readRecords(file) {
  const bytes = optionalInput(LABEL, file, { kind: "bytes" });
  if (bytes === null) return [];
  const completeLength = bytes.lastIndexOf(NEWLINE) + 1;
  if (completeLength < bytes.length) truncateSync(file, completeLength);
  return bytes.subarray(0, completeLength).toString("utf8").split("\n").slice(0, -1).map((line, index) => {
    try {
      return JSON.parse(line);
    } catch {
      throw unreadableInput(LABEL, file, `${index + 1} 行目が JSON ではない`);
    }
  });
}

export class CallLedger {
  #file;
  #budgetMicros;
  #identity = null;
  #earlierMicros = 0;
  #calls = new Map();

  constructor({ file, budgetMicros }) {
    this.#file = file;
    this.#budgetMicros = budgetMicros;
    readRecords(file).forEach((record, index) => {
      if (!this.#apply(record)) throw unreadableInput(LABEL, file, `${index + 1} 行目が台帳の順番や形に合わない`);
    });
  }

  #apply(record) {
    if (!isRecord(record)) return false;
    if (record.type === "opened") {
      if (typeof record.identity !== "string") return false;
      this.#earlierMicros = this.spentMicros();
      this.#calls = new Map();
      this.#identity = record.identity;
      return true;
    }
    const transition = Object.hasOwn(TRANSITIONS, record.type) ? TRANSITIONS[record.type] : undefined;
    const call = this.#calls.get(record.key) ?? UNSENT;
    if (this.#identity === null || typeof record.key !== "string" || call.status !== transition?.from || !transition.isValid(record)) return false;
    this.#calls.set(record.key, transition.next(call, record));
    return true;
  }

  #record(record) {
    if (!this.#apply(record)) throw new Error(`台帳に書けない順番: ${record.type} ${record.key}`);
    const descriptor = openSync(this.#file, "a", 0o600);
    try {
      writeSync(descriptor, `${JSON.stringify(record)}\n`);
      fsyncSync(descriptor);
    } finally {
      closeSync(descriptor);
    }
  }

  open(identity, { restart = false } = {}) {
    if (this.#identity === identity) return;
    if (this.#identity !== null && !restart) {
      throw new TrialError("前に実行したときと、文書・質問・画像・指示の文・為替のどれかが違う。済んだ分と混ざるので続けない。元に戻すか、--restart を付けて最初から呼び直す（使った額は引き継ぐ）");
    }
    this.#record({ type: "opened", identity });
  }

  spentMicros() {
    return [...this.#calls.values()].reduce((total, call) => total + spentOn(call), this.#earlierMicros);
  }

  pendingKeys() {
    return [...this.#calls].filter(([, { status }]) => status === "pending").map(([key]) => key);
  }

  resultOf(key) {
    const call = this.#calls.get(key);
    return call?.status === "done" ? call.result : null;
  }

  start(key, boundMicros) {
    if (this.spentMicros() + boundMicros > this.#budgetMicros) throw new TrialStop("budget", "次の呼び出しで上限の額を超えうるので、呼ばずに止めた");
    this.#record({ type: "started", key, boundMicros });
  }

  settle(key, result) {
    this.#record({ type: "settled", key, ...result });
  }

  decidePending(decision) {
    for (const key of this.pendingKeys()) this.#record({ type: decision, key });
  }
}
