import type { ProviderCostQuote } from "../usage/index.js";
import { createD1UsageRepository } from "../usage/repository.js";
import { readConversationRetention } from "../retention/conversation-retention.js";
import {
  runLocalAiDispatchWorker,
  type LocalDispatchOutcome,
  type LocalSyntheticProviderContext,
} from "./dispatch-worker.js";
import type { ProviderAdapter } from "./provider.js";
import { systemClock } from "../../platform/clock.js";

const BATCH_SIZE = 10;
const LEASE_MS = 120_000;
const MAX_OUTPUT_TOKENS = 1_024;

export const WORKER_AI_DISPATCH_BATCHES = { afterAcceptance: 1, scheduled: 5 } as const;
export type WorkerAiDispatchBatches = (typeof WORKER_AI_DISPATCH_BATCHES)[keyof typeof WORKER_AI_DISPATCH_BATCHES];

export interface WorkerAiDispatchOptions {
  readonly database: D1Database;
  readonly bucket?: R2Bucket;
  readonly maxBatches: WorkerAiDispatchBatches;
  readonly provider: (context: LocalSyntheticProviderContext) => ProviderAdapter;
  readonly providerCost: (context: LocalSyntheticProviderContext) => ProviderCostQuote;
  readonly runnable: (context: LocalSyntheticProviderContext) => boolean;
}

export interface WorkerAiDispatchSummary {
  readonly candidates: number;
  readonly counts: Readonly<Record<LocalDispatchOutcome, number>>;
}

const OUTCOMES: readonly LocalDispatchOutcome[] = ["completed", "failed", "unknown", "released", "contended", "skipped", "error"];
const PROGRESS_OUTCOMES: readonly LocalDispatchOutcome[] = ["completed", "failed", "unknown"];

async function reservedUserCredits(database: D1Database, context: LocalSyntheticProviderContext): Promise<number> {
  const reservation = await createD1UsageRepository(database).getReservationForRun(context.runId, context.organizationId);
  if (reservation === null) throw new Error("AI_RESERVATION_NOT_FOUND");
  return reservation.reservedUserCredits;
}

export async function runWorkerAiDispatch(options: WorkerAiDispatchOptions): Promise<WorkerAiDispatchSummary> {
  const counts: Record<LocalDispatchOutcome, number> = {
    completed: 0, failed: 0, unknown: 0, released: 0, contended: 0, skipped: 0, error: 0,
  };
  let candidates = 0;
  for (let batch = 0; batch < options.maxBatches; batch += 1) {
    const report = await runLocalAiDispatchWorker({
      database: options.database,
      ...(options.bucket === undefined ? {} : { bucket: options.bucket }),
      now: systemClock.isoString,
      maxCandidates: BATCH_SIZE,
      leaseDurationMs: LEASE_MS,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      provider: options.provider,
      providerCost: options.providerCost,
      runnable: options.runnable,
      consumedUserCredits: (context) => reservedUserCredits(options.database, context),
      resultRetentionExpiresAt: async (context) =>
        (await readConversationRetention(options.database, context.organizationId, Date.parse(context.now))).expiresAt,
    });
    candidates += report.candidates;
    for (const outcome of OUTCOMES) counts[outcome] += report.counts[outcome];
    const progressed = PROGRESS_OUTCOMES.some((outcome) => report.counts[outcome] > 0);
    if (report.candidates < BATCH_SIZE || !progressed) break;
  }
  return { candidates, counts };
}
