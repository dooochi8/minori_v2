import { SCHEDULED_TASKS } from "../../dist/transport/scheduled-run.js";

export const RETENTION_TASKS = SCHEDULED_TASKS.filter((task) => task !== "ai_dispatch");
