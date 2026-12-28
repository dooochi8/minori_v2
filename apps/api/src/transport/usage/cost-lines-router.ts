import { COST_LINE_MAX_JPY, COST_LINE_MIN_JPY, decodeCostLinesChange, isApiIdentifier, type ChangedCostLines, type CostLinesErrorCode } from "@minori/contracts";
import { Hono, type Context } from "hono";

import { readOrganizationAccess } from "../../domain/tenancy/organization-actor.js";
import { commitCostLinesChange } from "../../domain/usage/cost-lines.js";
import { systemClock } from "../../platform/clock.js";
import { errorName } from "../../platform/failure.js";
import type { VerifiedSessionResolver } from "../../session-state.js";
import type { RequestBody } from "../request-body.js";

type Environment = { Bindings: CloudflareBindings };

export interface CostLinesRouterOptions {
  readonly getVerifiedSession: VerifiedSessionResolver;
  readonly isTrustedOrigin: (request: Request, bindings: CloudflareBindings) => boolean;
  readonly readBody: (request: Request) => Promise<RequestBody>;
  readonly now?: () => number;
}

const REFUSALS: Readonly<Record<CostLinesErrorCode, Readonly<{ status: 400 | 401 | 403 | 404 | 409 | 503; message: string }>>> = {
  INVALID_REQUEST: { status: 400, message: "入力内容を確認してください。" },
  COST_LINES_NOT_ALLOWED: { status: 400, message: `額は${COST_LINE_MIN_JPY}円から${COST_LINE_MAX_JPY.toLocaleString("ja-JP")}円までの整数で、知らせる額を止める額以下にしてください。` },
  VERIFIED_SESSION_REQUIRED: { status: 401, message: "メール確認済みのログインが必要です。" },
  UNTRUSTED_ORIGIN: { status: 403, message: "この送信元からは操作できません。" },
  COST_LINES_OWNER_REQUIRED: { status: 403, message: "額を変更できるのは園のownerだけです。" },
  ORGANIZATION_NOT_FOUND: { status: 404, message: "園が見つかりません。" },
  COST_LINES_CHANGED: { status: 409, message: "額の設定が更新されています。再取得して確認してください。" },
  COST_LINES_UNAVAILABLE: { status: 503, message: "額の設定を現在利用できません。" },
};

class CostLinesRefusal extends Error {
  constructor(readonly code: CostLinesErrorCode) {
    super(code);
    this.name = "CostLinesRefusal";
  }
}

export function createCostLinesRouter(options: CostLinesRouterOptions) {
  const router = new Hono<Environment>();
  const now = options.now ?? systemClock.epochMs;

  async function change(context: Context<Environment>): Promise<ChangedCostLines> {
    const { raw: request } = context.req;
    if (!options.isTrustedOrigin(request, context.env)) throw new CostLinesRefusal("UNTRUSTED_ORIGIN");
    const organizationId = context.req.param("organizationId");
    if (!isApiIdentifier(organizationId) || new URL(request.url).search !== "") throw new CostLinesRefusal("INVALID_REQUEST");
    const session = await options.getVerifiedSession(request, context.env);
    if (session === null) throw new CostLinesRefusal("VERIFIED_SESSION_REQUIRED");
    const actor = { sessionId: session.sessionId, userId: session.userId, organizationId };
    const body = await options.readBody(request).catch(() => null);
    const decoded = decodeCostLinesChange(body?.kind === "json" ? body.value : null);
    const access = await readOrganizationAccess(context.env.DB, actor, now());
    if (access.kind === "session_ended") throw new CostLinesRefusal("VERIFIED_SESSION_REQUIRED");
    if (access.kind === "no_membership" || !access.organizationActive) throw new CostLinesRefusal("ORGANIZATION_NOT_FOUND");
    if (access.role !== "owner") throw new CostLinesRefusal("COST_LINES_OWNER_REQUIRED");
    if (!decoded.ok) throw new CostLinesRefusal(decoded.code);
    const changed = await commitCostLinesChange(context.env.DB, actor, decoded.request, now());
    if (changed === null) throw new CostLinesRefusal("COST_LINES_CHANGED");
    return changed;
  }

  router.put("/organizations/:organizationId/cost-lines", async (context) => {
    context.header("cache-control", "no-store");
    context.header("pragma", "no-cache");
    try {
      return context.json(await change(context), 200);
    } catch (error) {
      if (!(error instanceof CostLinesRefusal)) console.error(JSON.stringify({ event: "cost_lines.unavailable", error: errorName(error) }));
      const code = error instanceof CostLinesRefusal ? error.code : "COST_LINES_UNAVAILABLE";
      const { status, message } = REFUSALS[code];
      return context.json({ code, message }, status);
    }
  });

  return router;
}
