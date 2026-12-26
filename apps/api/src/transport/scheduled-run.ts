import { describeFailure } from "../domain/retention/conversation-retention.js";
import { systemClock } from "../platform/clock.js";

export type ScheduledTaskOutcome =
  | { readonly task: string; readonly ok: true }
  | { readonly task: string; readonly ok: false; readonly error: unknown };

export type ScheduledTaskGroup = () => Promise<readonly ScheduledTaskOutcome[]>;

export const SCHEDULED_RUN_EVENT = "scheduled_run";

const UNEXPECTED_TASK = "scheduled.unexpected";

export async function runLoggedScheduledTask(task: string, run: () => Promise<object>): Promise<ScheduledTaskOutcome> {
  try {
    console.info(JSON.stringify({ event: task, ...(await run()) }));
    return { task, ok: true };
  } catch (error) {
    console.error(JSON.stringify({ event: task, error: describeFailure(error) }));
    return { task, ok: false, error };
  }
}

export async function runScheduledTasks(
  trigger: { readonly scheduledTime: number; readonly cron: string },
  groups: readonly ScheduledTaskGroup[],
  clock: { epochMs(): number } = systemClock,
): Promise<void> {
  const startedAt = clock.epochMs();
  const settled = await Promise.allSettled(groups.map(async (group) => group()));
  const outcomes = settled.flatMap((result): readonly ScheduledTaskOutcome[] =>
    result.status === "fulfilled" ? result.value : [{ task: UNEXPECTED_TASK, ok: false, error: result.reason }]);
  const failures = outcomes.flatMap((outcome) => (outcome.ok ? [] : [outcome]));
  const line = JSON.stringify({
    event: SCHEDULED_RUN_EVENT,
    outcome: failures.length === 0 ? "succeeded" : "failed",
    cron: trigger.cron,
    scheduled_time: trigger.scheduledTime,
    duration_ms: clock.epochMs() - startedAt,
    tasks: outcomes.map((outcome) => outcome.task),
    failed_tasks: failures.map((failure) => failure.task),
  });
  const [firstFailure] = failures;
  if (firstFailure === undefined) {
    console.info(line);
    return;
  }
  console.error(line);
  throw firstFailure.error;
}
