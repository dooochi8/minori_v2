import { CLIENT_ERROR_REPORT_MAX_BYTES, isClientErrorReport } from "@minori/contracts";
import { Hono, type Context } from "hono";

import { recordClientErrorWithinLimit } from "../../domain/client-errors/store.js";
import { systemClock } from "../../platform/clock.js";
import type { VerifiedSessionResolver } from "../../session-state.js";
import { readBoundedJson } from "../request-body.js";

type AppEnvironment = { Bindings: CloudflareBindings };

export interface ClientErrorsRouterOptions {
  readonly getVerifiedSession: VerifiedSessionResolver;
  readonly isTrustedOrigin: (request: Request, bindings: CloudflareBindings) => boolean;
  readonly now?: () => number;
}

const NO_STORE = { "cache-control": "no-store", pragma: "no-cache" } as const;

function refuse(context: Context<AppEnvironment>, status: 400 | 401 | 403 | 429 | 503, code: string, message: string, headers: { readonly "retry-after"?: string } = {}): Response {
  return context.json({ code, message }, status, { ...NO_STORE, ...headers });
}

function readReport(request: Request): Promise<unknown> {
  return readBoundedJson(request, CLIENT_ERROR_REPORT_MAX_BYTES).catch(() => null);
}

export function createClientErrorsRouter(options: ClientErrorsRouterOptions) {
  const router = new Hono<AppEnvironment>();
  const now = options.now ?? systemClock.epochMs;

  router.post("/client-errors", async (context) => {
    try {
      if (!options.isTrustedOrigin(context.req.raw, context.env)) {
        return refuse(context, 403, "UNTRUSTED_ORIGIN", "この送信元からは記録できません。");
      }
      const session = await options.getVerifiedSession(context.req.raw, context.env);
      if (session === null) {
        return refuse(context, 401, "VERIFIED_SESSION_REQUIRED", "メール確認済みのログインが必要です。");
      }
      const report = await readReport(context.req.raw);
      if (!isClientErrorReport(report)) {
        return refuse(context, 400, "INVALID_CLIENT_ERROR_REPORT", "記録の形式を確認してください。");
      }
      const result = await recordClientErrorWithinLimit(context.env.DB, {
        report,
        userId: session.userId,
        secret: context.env.AUTH_SECRET,
        nowEpochMs: now(),
      });
      if (!result.recorded) {
        return refuse(context, 429, "CLIENT_ERRORS_RATE_LIMITED", "しばらく待ってから送ってください。", {
          "retry-after": String(result.retryAfterSeconds),
        });
      }
      return context.body(null, 204, NO_STORE);
    } catch {
      return refuse(context, 503, "CLIENT_ERRORS_UNAVAILABLE", "エラーの記録を現在利用できません。");
    }
  });

  return router;
}
