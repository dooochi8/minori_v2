import { Hono } from "hono";

import {
  aiRunHistoryTitleRule,
  parseAiRunHistoryEntryChange,
  type AiRunHistoryEntryChange,
} from "@minori/contracts";

import { readBoundedJson } from "../request-body.js";
import {
  isHistoryItem,
  isValidRunId,
  type AiRunHistoryAuthorizationInput,
  type AiRunHistoryItem,
} from "./router.js";

const MAX_CHANGE_BODY_BYTES = 4_096;

const ENTRY_ERROR_MESSAGES = {
  INVALID_RUN_ID: "Run IDを確認してください。",
  UNTRUSTED_ORIGIN: "この送信元からは履歴を変更できません。",
  VERIFIED_SESSION_REQUIRED: "ログインが必要です。",
  INVALID_HISTORY_ENTRY_CHANGE: `変更内容を確認してください。${aiRunHistoryTitleRule()}`,
  RUN_NOT_FOUND: "実行結果が見つかりません。",
  HISTORY_TITLE_UNAVAILABLE: "保持期間が過ぎた結果や、結果のない実行にはタイトルを付けられません。",
  HISTORY_ENTRY_UNAVAILABLE: "履歴を現在変更できません。",
} as const;

type EntryErrorCode = keyof typeof ENTRY_ERROR_MESSAGES;

type AppEnvironment = { Bindings: CloudflareBindings };

export interface AiRunHistoryEntryLookup {
  readonly runId: string;
  readonly userId: string;
  readonly now: string;
}

export interface AiRunHistoryEntryUpdate {
  readonly runId: string;
  readonly organizationId: string;
  readonly userId: string;
  readonly change: AiRunHistoryEntryChange;
  readonly now: string;
}

export interface AiRunHistoryEntryRepository {
  findOwnedEntry(input: AiRunHistoryEntryLookup): Promise<AiRunHistoryItem | null>;
  updateEntry(input: AiRunHistoryEntryUpdate): Promise<AiRunHistoryItem | null>;
}

export interface AiRunHistoryEntryRouterDependencies {
  readonly repository:
    | AiRunHistoryEntryRepository
    | ((bindings: CloudflareBindings) => AiRunHistoryEntryRepository);
  readonly getVerifiedSession: (
    request: Request,
    bindings: CloudflareBindings,
  ) => Promise<{ sessionId: string; userId: string } | null>;
  readonly isTrustedOrigin: (request: Request, bindings: CloudflareBindings) => boolean;
  readonly authorizeOrganizationAccess: (
    input: AiRunHistoryAuthorizationInput,
  ) => Promise<boolean>;
  readonly now?: () => string;
}

function jsonResponse(value: unknown, status: number): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      "cache-control": "no-store",
      "content-type": "application/json; charset=UTF-8",
    },
  });
}

function errorResponse(code: EntryErrorCode, status: number): Response {
  return jsonResponse(
    { code, message: ENTRY_ERROR_MESSAGES[code], request_id: crypto.randomUUID() },
    status,
  );
}

function openRepository(
  dependencies: AiRunHistoryEntryRouterDependencies,
  bindings: CloudflareBindings,
): AiRunHistoryEntryRepository {
  const { repository } = dependencies;
  return typeof repository === "function" ? repository(bindings) : repository;
}

async function readChange(request: Request): Promise<AiRunHistoryEntryChange | null> {
  try {
    return parseAiRunHistoryEntryChange(await readBoundedJson(request, MAX_CHANGE_BODY_BYTES));
  } catch {
    return null;
  }
}

export function createAiRunHistoryEntryRouter(
  dependencies: AiRunHistoryEntryRouterDependencies,
): Hono<AppEnvironment> {
  const app = new Hono<AppEnvironment>();

  app.patch("/:runId", async (context) => {
    const runId = context.req.param("runId");
    if (!isValidRunId(runId)) return errorResponse("INVALID_RUN_ID", 400);
    const request = context.req.raw;
    if (dependencies.isTrustedOrigin(request, context.env) !== true) {
      return errorResponse("UNTRUSTED_ORIGIN", 403);
    }
    let session: { sessionId: string; userId: string } | null;
    try {
      session = await dependencies.getVerifiedSession(request, context.env);
    } catch {
      return errorResponse("HISTORY_ENTRY_UNAVAILABLE", 503);
    }
    if (session === null) return errorResponse("VERIFIED_SESSION_REQUIRED", 401);

    const change = await readChange(request);
    if (change === null) return errorResponse("INVALID_HISTORY_ENTRY_CHANGE", 400);

    const repository = openRepository(dependencies, context.env);
    const now = dependencies.now?.() ?? new Date().toISOString();
    try {
      const owned = await repository.findOwnedEntry({ runId, userId: session.userId, now });
      if (owned === null) return errorResponse("RUN_NOT_FOUND", 404);
      const authorized = await dependencies.authorizeOrganizationAccess({
        request,
        bindings: context.env,
        sessionId: session.sessionId,
        userId: session.userId,
        organizationId: owned.organizationId,
      });
      if (authorized !== true) return errorResponse("RUN_NOT_FOUND", 404);
      if (typeof change.title === "string" && !owned.resultAvailable) {
        return errorResponse("HISTORY_TITLE_UNAVAILABLE", 409);
      }
      const updated = await repository.updateEntry({
        runId,
        organizationId: owned.organizationId,
        userId: session.userId,
        change,
        now,
      });
      if (updated === null) return errorResponse("RUN_NOT_FOUND", 404);
      if (
        !isHistoryItem(updated) ||
        updated.runId !== runId ||
        updated.userId !== session.userId ||
        updated.organizationId !== owned.organizationId
      ) {
        return errorResponse("HISTORY_ENTRY_UNAVAILABLE", 503);
      }
      return jsonResponse(updated, 200);
    } catch {
      return errorResponse("HISTORY_ENTRY_UNAVAILABLE", 503);
    }
  });

  return app;
}
