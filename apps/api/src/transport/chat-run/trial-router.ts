import { Hono, type Context } from "hono";

import { errorBody, NO_STORE_HEADERS } from "../../auth-http.js";
import { isCurrentOperator, type OperatorSession } from "../../domain/ops/overview-service.js";
import { systemClock } from "../../platform/clock.js";

type AppEnvironment = { Bindings: CloudflareBindings };

export interface ChatRunTrialRouterOptions {
  readonly getVerifiedSession: (request: Request, bindings: CloudflareBindings) => Promise<OperatorSession | null>;
  readonly isTrustedOrigin: (request: Request, bindings: CloudflareBindings) => boolean;
  readonly readJson: (request: Request) => Promise<unknown>;
}

const TRIAL_PATH = "/ops/chat-run-trials/:trialId";
const TRIAL_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function notFound(context: Context<AppEnvironment>): Response {
  return context.json(errorBody("NOT_FOUND", "ページが見つかりません。"), 404, NO_STORE_HEADERS);
}

function withWorkerVersion(context: Context<AppEnvironment>, response: Response): Response {
  const answered = new Response(response.body, response);
  answered.headers.set("x-chat-run-worker-version", context.env.CF_VERSION_METADATA.id);
  return answered;
}

export function createChatRunTrialRouter(options: ChatRunTrialRouterOptions) {
  const router = new Hono<AppEnvironment>();

  async function operatorTrial(context: Context<AppEnvironment>, trialId: string): Promise<DurableObjectStub | null> {
    const { APP_ENV: environment, CHAT_RUN_TRIALS: trials, DB: database } = context.env;
    if (environment !== "development" || trials === undefined || !TRIAL_ID_PATTERN.test(trialId)) return null;
    if (context.req.raw.headers.has("origin") && !options.isTrustedOrigin(context.req.raw, context.env)) return null;
    try {
      const session = await options.getVerifiedSession(context.req.raw, context.env);
      if (session === null || !(await isCurrentOperator(database, session, systemClock.epochMs()))) return null;
      return trials.get(trials.idFromName(`${session.userId}:${trialId}`));
    } catch {
      return null;
    }
  }

  router.put(TRIAL_PATH, async (context) => {
    if (!options.isTrustedOrigin(context.req.raw, context.env)) return notFound(context);
    const trial = await operatorTrial(context, context.req.param("trialId"));
    if (trial === null) return notFound(context);
    const plan = await options.readJson(context.req.raw).catch(() => null);
    return withWorkerVersion(context, await trial.fetch("https://chat-run-trial/", { method: "PUT", body: JSON.stringify(plan) }));
  });

  router.get(`${TRIAL_PATH}/partial`, async (context) => {
    const trial = await operatorTrial(context, context.req.param("trialId"));
    if (trial === null) return notFound(context);
    return withWorkerVersion(context, await trial.fetch(`https://chat-run-trial/partial${new URL(context.req.url).search}`));
  });

  return router;
}
