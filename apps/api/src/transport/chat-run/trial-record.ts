import { isRecord } from "@minori/contracts";

export const TRIAL_SECONDS = { min: 1, max: 600 } as const;
export const TRIAL_DATABASE_CALLS = { beforeSending: 20, afterReply: 30 } as const;

export interface TrialPlan {
  readonly seconds: number;
  readonly cpuLoad: boolean;
}

export type TrialStatus = "preparing" | "writing" | "succeeded" | "failed" | "unknown";

export interface TrialRecord extends TrialPlan {
  readonly status: TrialStatus;
  readonly databaseCalls: number;
  readonly writtenLength: number;
  readonly requestedAt: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
}

export function parseTrialPlan(value: unknown): TrialPlan | null {
  if (!isRecord(value) || Object.keys(value).length !== 2) return null;
  const { seconds, cpu_load: cpuLoad } = value;
  if (typeof seconds !== "number" || !Number.isSafeInteger(seconds) || typeof cpuLoad !== "boolean") return null;
  return seconds >= TRIAL_SECONDS.min && seconds <= TRIAL_SECONDS.max ? { seconds, cpuLoad } : null;
}

export function requestedTrial(plan: TrialPlan, requestedAt: string): TrialRecord {
  return { ...plan, status: "preparing", databaseCalls: 0, writtenLength: 0, requestedAt, startedAt: null, finishedAt: null };
}
