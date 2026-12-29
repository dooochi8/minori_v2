import { closeSync, fsyncSync, openSync, truncateSync, writeSync } from "node:fs";
import { isRecord } from "../../../packages/contracts/src/record.ts";
import { optionalInput, unreadableInput } from "../../cli-input.mjs";
import { TrialStop } from "./trial-error.mjs";

const LABEL = "呼び出しの台帳";
const NEWLINE = 0x0a;
const OUTCOMES = ["succeeded", "failed", "rejected"];
const NEVER_CALLED = Object.freeze({ status: "ready", settledMicros: 0, reservedMicros: 0, losses: [], result: null });
const SKIPPED = Object.freeze({ outcome: "skipped", reason: "skipped" });
const INTERRUPTED = Object.freeze({ reason: "interrupted", elapsedMs: null });

const spentOn = ({ settledMicros, reservedMicros }) => settledMicros + reservedMicros;
const lossesOf = ({ status, losses }) => (status === "pending" ? [...losses, INTERRUPTED] : losses);
const isAmount = (value) => Number.isSafeInteger(value) && value >= 0;
const giveUp = (call) => ({ settledMicros: spentOn(call), reservedMicros: 0, losses: lossesOf(call) });

const TRANSITIONS = {
  started: {
    from: ["ready"],
    isValid: ({ boundMicros }) => isAmount(boundMicros),
    next: (call, { boundMicros }) => ({ ...call, status: "pending", reservedMicros: boundMicros }),
  },
  settled: {
    from: ["pending"],
    isValid: ({ outcome, costMicros }) => OUTCOMES.includes(outcome) && isAmount(costMicros),
    next: (call, result) => ({
      ...call, status: result.outcome === "rejected" ? "ready" : "done", settledMicros: call.settledMicros + result.costMicros, reservedMicros: 0, result,
    }),
  },
  lost: {
    from: ["pending"],
    isValid: ({ reason, elapsedMs }) => typeof reason === "string" && isAmount(elapsedMs),
    next: (call, { reason, elapsedMs }) => ({ ...call, status: "undecided", losses: [...call.losses, { reason, elapsedMs }] }),
  },
  retried: {
    from: ["pending", "undecided"],
    isValid: () => true,
    next: (call) => ({ ...call, ...giveUp(call), status: "ready" }),
  },
  skipped: {
    from: ["pending", "undecided"],
    isValid: () => true,
    next: (call) => ({ ...call, ...giveUp(call), status: "done", result: SKIPPED }),
  },
};

function recordsAfterRepair(file) {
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

class CallLedger {
  #file;
  #budgetMicros;
  #calls = new Map();

  constructor({ file, budgetMicros }, records) {
    this.#file = file;
    this.#budgetMicros = budgetMicros;
    records.forEach((record, index) => {
      if (!this.#apply(record)) throw unreadableInput(LABEL, file, `${index + 1} 行目が台帳の順番や形に合わない`);
    });
  }

  #apply(record) {
    if (!isRecord(record) || typeof record.key !== "string" || !Object.hasOwn(TRANSITIONS, record.type)) return false;
    const { from, isValid, next } = TRANSITIONS[record.type];
    const call = this.#calls.get(record.key) ?? NEVER_CALLED;
    if (!from.includes(call.status) || !isValid(record)) return false;
    this.#calls.set(record.key, next(call, record));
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

  spentMicros() {
    return [...this.#calls.values()].reduce((total, call) => total + spentOn(call), 0);
  }

  unresolvedKeys() {
    return [...this.#calls].filter(([, { status }]) => status === "pending" || status === "undecided").map(([key]) => key);
  }

  losses() {
    return [...this.#calls.values()].flatMap(lossesOf);
  }

  resultOf(key) {
    const call = this.#calls.get(key);
    return call?.status === "done" ? call.result : null;
  }

  start(key, boundMicros) {
    if (this.spentMicros() + boundMicros > this.#budgetMicros) throw new TrialStop("次の呼び出しで上限の額を超えうるので、呼ばずに止めた");
    this.#record({ type: "started", key, boundMicros });
  }

  settle(key, result) {
    this.#record({ type: "settled", key, ...result });
  }

  lose(key, loss) {
    this.#record({ type: "lost", key, ...loss });
  }

  decideUnresolved(decision) {
    for (const key of this.unresolvedKeys()) this.#record({ type: decision, key });
  }
}

export const openLedger = (options) => new CallLedger(options, recordsAfterRepair(options.file));
