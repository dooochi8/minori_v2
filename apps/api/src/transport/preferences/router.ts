import { validateHomeAppPreferencesInput, type HomeAppPreferencesRejection } from "@minori/contracts";
import { Hono, type Context } from "hono";

import { readHomeAppPreferences, saveHomeAppPreferences } from "../../domain/preferences/home-apps.js";
import type { VerifiedSession, VerifiedSessionResolver } from "../../session-state.js";
import { hasIdempotencyKeyShape } from "../request-body.js";
import { systemClock } from "../../platform/clock.js";

type AppEnvironment = { Bindings: CloudflareBindings };

export interface PreferencesRouterOptions {
  readonly getVerifiedSession: VerifiedSessionResolver;
  readonly isTrustedOrigin: (request: Request, bindings: CloudflareBindings) => boolean;
  readonly readJson: (request: Request) => Promise<unknown>;
  readonly now?: () => Date;
}

const HOME_APPS_PATH = "/user-preferences/home-apps";
const NO_STORE = { "cache-control": "no-store", pragma: "no-cache" } as const;

const REJECTION_MESSAGES: Readonly<Record<HomeAppPreferencesRejection, string>> = {
  invalid_shape: "入力内容を確認してください。",
  unknown_app: "存在しないAppはお気に入りにできません。",
  duplicate_app: "同じAppを重ねてお気に入りにできません。",
};

type ErrorStatus = 400 | 401 | 403 | 503;

function errorResponse(context: Context<AppEnvironment>, status: ErrorStatus, code: string, message: string): Response {
  return context.json({ code, message }, status, NO_STORE);
}

function unavailable(context: Context<AppEnvironment>): Response {
  return errorResponse(context, 503, "PREFERENCES_UNAVAILABLE", "利用者設定を現在利用できません。");
}

async function resolveSession(
  context: Context<AppEnvironment>,
  options: PreferencesRouterOptions,
): Promise<VerifiedSession | Response> {
  const session = await options.getVerifiedSession(context.req.raw, context.env);
  if (session === null) {
    return errorResponse(context, 401, "VERIFIED_SESSION_REQUIRED", "メール確認済みのログインが必要です。");
  }
  return session;
}

export function createPreferencesRouter(options: PreferencesRouterOptions) {
  const router = new Hono<AppEnvironment>();
  const now = options.now ?? (() => new Date(systemClock.epochMs()));

  router.get(HOME_APPS_PATH, async (context) => {
    try {
      if (context.req.header("origin") !== undefined && !options.isTrustedOrigin(context.req.raw, context.env)) {
        return errorResponse(context, 403, "UNTRUSTED_ORIGIN", "この送信元からは取得できません。");
      }
      const session = await resolveSession(context, options);
      if (session instanceof Response) return session;
      return context.json(await readHomeAppPreferences(context.env.DB, session.userId), 200, NO_STORE);
    } catch {
      return unavailable(context);
    }
  });

  router.put(HOME_APPS_PATH, async (context) => {
    try {
      if (!options.isTrustedOrigin(context.req.raw, context.env)) {
        return errorResponse(context, 403, "UNTRUSTED_ORIGIN", "この送信元からは変更できません。");
      }
      if (!hasIdempotencyKeyShape(context.req.header("Idempotency-Key"))) {
        return errorResponse(context, 400, "INVALID_REQUEST", "Idempotency-Key を確認してください。");
      }
      const session = await resolveSession(context, options);
      if (session instanceof Response) return session;
      let input: unknown;
      try {
        input = await options.readJson(context.req.raw);
      } catch {
        return errorResponse(context, 400, "INVALID_REQUEST", "入力内容を確認してください。");
      }
      const validation = validateHomeAppPreferencesInput(input);
      if (!validation.ok) {
        return errorResponse(context, 400, "INVALID_HOME_APP_PREFERENCES", REJECTION_MESSAGES[validation.reason]);
      }
      return context.json(await saveHomeAppPreferences(context.env.DB, session.userId, validation.value, now()), 200, NO_STORE);
    } catch {
      return unavailable(context);
    }
  });

  return router;
}
