import { systemClock } from "../platform/clock.js";
import { describeError } from "../platform/failure.js";

export const SCHEDULED_TASKS = [
  "retention.scheduled",
  "retention.expired_bodies",
  "retention.waiting_runs",
  "retention.history_titles",
  "retention.feedback_snapshots",
  "retention.support_grant_reasons",
  "account_deletion.purge",
  "retention.usage_audit_logs",
  "retention.client_error_counts",
  "retention.client_error_report_limits",
  "retention.ai_key_attempts",
  "ai_keys.reencrypt",
  "ai_dispatch",
] as const;

export type ScheduledTaskName = (typeof SCHEDULED_TASKS)[number];

export type ScheduledGroupName = "retention" | "ai_dispatch";

export interface ScheduledTaskOutcome {
  readonly task: ScheduledTaskName | `${ScheduledGroupName}.unexpected`;
  readonly ok: boolean;
}

export interface ScheduledTaskGroup {
  readonly name: ScheduledGroupName;
  readonly run: () => Promise<readonly ScheduledTaskOutcome[]>;
  readonly describe: (error: unknown) => string;
}

export interface ScheduledTrigger {
  readonly scheduledTime: number;
  readonly cron: string;
}

export class ScheduledRunFailedError extends Error {
  constructor(readonly failedTasks: readonly ScheduledTaskOutcome["task"][]) {
    super(`SCHEDULED_RUN_FAILED: ${failedTasks.join(",")}`);
    this.name = "ScheduledRunFailedError";
  }
}

export async function runLoggedScheduledTask(
  task: ScheduledTaskName,
  run: () => Promise<object>,
  describe: (error: unknown) => string = describeError,
): Promise<ScheduledTaskOutcome> {
  try {
    console.info(JSON.stringify({ event: task, ...(await run()) }));
    return { task, ok: true };
  } catch (error) {
    console.error(JSON.stringify({ event: task, error: describe(error) }));
    return { task, ok: false };
  }
}

async function runGroup(group: ScheduledTaskGroup): Promise<readonly ScheduledTaskOutcome[]> {
  try {
    return await group.run();
  } catch (error) {
    const task: ScheduledTaskOutcome["task"] = `${group.name}.unexpected`;
    console.error(JSON.stringify({ event: task, error: group.describe(error) }));
    return [{ task, ok: false }];
  }
}

function scheduledRunLine(trigger: ScheduledTrigger, fields: object): string {
  return JSON.stringify({ event: "scheduled_run", cron: trigger.cron, scheduled_time: trigger.scheduledTime, ...fields });
}

export function logScheduledRunSkipped(trigger: ScheduledTrigger, reason: "maintenance"): void {
  console.info(scheduledRunLine(trigger, { outcome: "skipped", reason, duration_ms: 0, tasks: [], failed_tasks: [] }));
}

export async function runScheduledTasks(
  trigger: ScheduledTrigger,
  groups: readonly ScheduledTaskGroup[],
  clock: { epochMs(): number } = systemClock,
): Promise<void> {
  const startedAt = clock.epochMs();
  const outcomes = (await Promise.all(groups.map(runGroup))).flat();
  const failedTasks = outcomes.filter((outcome) => !outcome.ok).map((outcome) => outcome.task);
  const line = scheduledRunLine(trigger, {
    outcome: failedTasks.length === 0 ? "succeeded" : "failed",
    duration_ms: clock.epochMs() - startedAt,
    tasks: outcomes.map((outcome) => outcome.task),
    failed_tasks: failedTasks,
  });
  if (failedTasks.length === 0) {
    console.info(line);
    return;
  }
  console.error(line);
  throw new ScheduledRunFailedError(failedTasks);
}
