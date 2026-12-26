import { WORKER_AI_DISPATCH_BATCHES } from "../domain/ai/worker-dispatch.js";
import { parseMaintenanceMode } from "../maintenance.js";
import { describeError, errorName } from "../platform/failure.js";
import { buildAiWorkerRuntime, parseAiWorkerConfig, warnInvalidAiWorkerConfig } from "./ai-runs/worker-runtime.js";
import { runScheduledRetention } from "./retention/scheduled.js";
import {
  logScheduledRunSkipped,
  runLoggedScheduledTask,
  runScheduledTasks,
  type ScheduledTaskGroup,
  type ScheduledTrigger,
} from "./scheduled-run.js";

function scheduledGroups(env: CloudflareBindings, scheduledTime: number): readonly ScheduledTaskGroup[] {
  const retention: ScheduledTaskGroup = { name: "retention", run: () => runScheduledRetention(env, scheduledTime), describe: describeError };
  const ai = parseAiWorkerConfig(env);
  warnInvalidAiWorkerConfig(ai);
  if (ai.kind !== "configured") return [retention];
  const dispatch: ScheduledTaskGroup = {
    name: "ai_dispatch",
    run: async () => [await runLoggedScheduledTask(
      "ai_dispatch",
      () => buildAiWorkerRuntime(ai).dispatch(env, WORKER_AI_DISPATCH_BATCHES.scheduled),
      errorName,
    )],
    describe: errorName,
  };
  return [retention, dispatch];
}

export function startScheduledRun(trigger: ScheduledTrigger, env: CloudflareBindings, context: Pick<ExecutionContext, "waitUntil">): void {
  if (parseMaintenanceMode(env.MAINTENANCE_MODE) === "closed") {
    logScheduledRunSkipped(trigger, "maintenance");
    return;
  }
  context.waitUntil(runScheduledTasks(trigger, scheduledGroups(env, trigger.scheduledTime)));
}
