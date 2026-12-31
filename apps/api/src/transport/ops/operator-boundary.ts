import type { Context } from "hono";

import { isCurrentOperator, type OperatorSession } from "../../domain/ops/overview-service.js";

export type OpsEnvironment = { Bindings: CloudflareBindings };

export interface OpsRouterOptions {
  readonly getVerifiedSession: (request: Request, bindings: CloudflareBindings) => Promise<OperatorSession | null>;
  readonly isTrustedOrigin: (request: Request, bindings: CloudflareBindings) => boolean;
  readonly readJson: (request: Request) => Promise<unknown>;
  readonly now?: () => number;
}

export const NO_STORE = { "cache-control": "no-store", pragma: "no-cache" } as const;

export function notFound(context: Context<OpsEnvironment>): Response {
  return context.json({ code: "NOT_FOUND", message: "ページが見つかりません。" }, 404, NO_STORE);
}

export function unavailable(context: Context<OpsEnvironment>): Response {
  return context.json({ code: "OPS_UNAVAILABLE", message: "運営画面の情報を現在取得できません。" }, 503, NO_STORE);
}

export async function confirmedOperator(
  context: Context<OpsEnvironment>,
  options: OpsRouterOptions,
  nowEpochMs: number,
): Promise<OperatorSession | null> {
  try {
    if (context.req.header("origin") && !options.isTrustedOrigin(context.req.raw, context.env)) return null;
    if (new URL(context.req.url).search !== "") return null;
    const session = await options.getVerifiedSession(context.req.raw, context.env);
    if (session === null) return null;
    return await isCurrentOperator(context.env.DB, session, nowEpochMs) ? session : null;
  } catch {
    return null;
  }
}

export async function confirmedWritingOperator(
  context: Context<OpsEnvironment>,
  options: OpsRouterOptions,
  nowEpochMs: number,
): Promise<OperatorSession | null> {
  if (!options.isTrustedOrigin(context.req.raw, context.env)) return null;
  return confirmedOperator(context, options, nowEpochMs);
}
