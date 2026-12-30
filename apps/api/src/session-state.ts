import type { AuthenticatedSessionResponse } from "@minori/contracts";

import type { AuthRuntime } from "./auth.js";
import { SESSION_ABSOLUTE_SECONDS, SESSION_IDLE_SECONDS } from "./auth.js";
import { systemClock } from "./platform/clock.js";

export interface AuthenticatedUpstream {
  response: AuthenticatedSessionResponse;
  session: {
    id: string;
    token: string;
    userId: string;
    createdAtMs: number;
    updatedAtMs: number;
  };
}

function timestamp(value: unknown): number | null {
  if (typeof value !== "string" && !(value instanceof Date)) return null;
  const result = new Date(value).getTime();
  return Number.isFinite(result) ? result : null;
}

export function authenticatedUpstream(value: unknown): AuthenticatedUpstream | null {
  if (typeof value !== "object" || value === null) return null;
  const candidate = value as {
    user?: { emailVerified?: unknown; name?: unknown; email?: unknown };
    session?: {
      id?: unknown;
      token?: unknown;
      userId?: unknown;
      createdAt?: unknown;
      updatedAt?: unknown;
    };
  };
  const createdAtMs = timestamp(candidate.session?.createdAt);
  const updatedAtMs = timestamp(candidate.session?.updatedAt);
  if (
    candidate.user?.emailVerified !== true ||
    typeof candidate.user.name !== "string" ||
    typeof candidate.user.email !== "string" ||
    typeof candidate.session?.id !== "string" ||
    typeof candidate.session.token !== "string" ||
    typeof candidate.session.userId !== "string" ||
    candidate.session.userId.length === 0 ||
    createdAtMs === null ||
    updatedAtMs === null
  ) {
    return null;
  }
  return {
    response: {
      status: "authenticated",
      user: {
        id: candidate.session.userId,
        name: candidate.user.name,
        email: candidate.user.email,
      },
    },
    session: {
      id: candidate.session.id,
      token: candidate.session.token,
      userId: candidate.session.userId,
      createdAtMs,
      updatedAtMs,
    },
  };
}

export function getSessionRequest(source: Request): Request {
  const url = new URL(source.url);
  url.pathname = "/api/auth/get-session";
  url.search = "";
  return new Request(url, { method: "GET", headers: source.headers });
}

export function isWithinSessionDeadlines(session: AuthenticatedUpstream["session"]): boolean {
  const now = systemClock.epochMs();
  return (
    now < session.createdAtMs + SESSION_ABSOLUTE_SECONDS * 1_000 &&
    now < session.updatedAtMs + SESSION_IDLE_SECONDS * 1_000
  );
}

export type AccountAccess = "active" | "deletion_pending" | "unavailable";

const ACCOUNT_ACCESS_SELECT = `SELECT state.status AS status,
    EXISTS (SELECT 1 FROM deletion_jobs AS deletion
      WHERE deletion.user_id = state.user_id AND deletion.status = 'pending' AND deletion.purge_at_ms > ?) AS deletion_pending
  FROM user_account_states AS state`;

interface AccountAccessRow {
  readonly status: string;
  readonly deletion_pending: number;
}

function accountAccessOf(row: AccountAccessRow | null): AccountAccess {
  if (row?.status === "active") return "active";
  return row?.status === "deleted" && row.deletion_pending === 1 ? "deletion_pending" : "unavailable";
}

async function readAccountAccessRow(database: D1Database, userId: string): Promise<AccountAccessRow | null> {
  return database
    .prepare(`${ACCOUNT_ACCESS_SELECT} WHERE state.user_id = ?`)
    .bind(systemClock.epochMs(), userId)
    .first<AccountAccessRow>();
}

export async function readAccountAccess(database: D1Database, userId: string): Promise<AccountAccess> {
  return accountAccessOf(await readAccountAccessRow(database, userId));
}

export async function readAccountAccessByEmail(database: D1Database, email: string): Promise<AccountAccess> {
  const row = await database
    .prepare(`${ACCOUNT_ACCESS_SELECT} JOIN user ON user.id = state.user_id WHERE user.email = ?`)
    .bind(systemClock.epochMs(), email)
    .first<AccountAccessRow>();
  return accountAccessOf(row);
}

export async function deleteUserSessions(database: D1Database, userId: string): Promise<void> {
  await database.prepare("DELETE FROM session WHERE user_id = ?").bind(userId).run();
}

export async function deleteSessionByToken(database: D1Database, userId: string, token: string): Promise<void> {
  await database.prepare("DELETE FROM session WHERE token = ? AND user_id = ?").bind(token, userId).run();
}

export async function deleteSession(
  database: D1Database,
  sessionId: string,
  userId: string,
): Promise<void> {
  await database
    .prepare("DELETE FROM session WHERE id = ? AND user_id = ?")
    .bind(sessionId, userId)
    .run();
}

export async function recordSessionActivity(
  database: D1Database,
  session: Pick<AuthenticatedUpstream["session"], "id" | "userId">,
  nowEpochMs: number,
): Promise<boolean> {
  const updated = await database
    .prepare(
      `UPDATE session SET updated_at = ?
       WHERE id = ? AND user_id = ?
         AND created_at > ? AND updated_at > ? AND expires_at > ?
         AND EXISTS (
           SELECT 1 FROM user_account_states
           WHERE user_id = session.user_id AND status = 'active'
         )`,
    )
    .bind(
      nowEpochMs,
      session.id,
      session.userId,
      nowEpochMs - SESSION_ABSOLUTE_SECONDS * 1_000,
      nowEpochMs - SESSION_IDLE_SECONDS * 1_000,
      nowEpochMs,
    )
    .run();
  return updated.meta.changes === 1;
}

export class SessionUnavailableError extends Error {
  readonly code = "SESSION_UNAVAILABLE";

  constructor() {
    super("SESSION_UNAVAILABLE");
  }
}

async function readAuthenticatedUpstream(
  auth: AuthRuntime,
  request: Request,
): Promise<AuthenticatedUpstream | null> {
  const upstream = await auth.handler(getSessionRequest(request));
  if (!upstream.ok) throw new SessionUnavailableError();
  return authenticatedUpstream(await upstream.json());
}

export type SessionResolution =
  | { readonly kind: "active" | "deletion_pending"; readonly authenticated: AuthenticatedUpstream }
  | { readonly kind: "signed_out" | "inactive" | "expired" };

export async function resolveSession(
  auth: AuthRuntime,
  request: Request,
  database: D1Database,
): Promise<SessionResolution> {
  const authenticated = await readAuthenticatedUpstream(auth, request);
  if (!authenticated) return { kind: "signed_out" };
  const { session } = authenticated;
  const access = await readAccountAccess(database, session.userId);
  if (access === "unavailable") {
    await deleteUserSessions(database, session.userId);
    return { kind: "inactive" };
  }
  if (!isWithinSessionDeadlines(session)) {
    await deleteSession(database, session.id, session.userId);
    return { kind: "expired" };
  }
  return { kind: access === "active" ? "active" : "deletion_pending", authenticated };
}

export interface VerifiedSession {
  readonly sessionId: string;
  readonly userId: string;
}

export interface OrganizationAccessInput {
  readonly request: Request;
  readonly bindings: CloudflareBindings;
  readonly sessionId: string;
  readonly userId: string;
  readonly organizationId: string;
}

export type OrganizationAccessCheck = (input: OrganizationAccessInput) => Promise<boolean>;

export type VerifiedSessionResolver = (
  request: Request,
  bindings: CloudflareBindings,
) => Promise<VerifiedSession | null>;

export function createVerifiedSessionResolver(
  createAuth: (bindings: CloudflareBindings) => AuthRuntime,
): VerifiedSessionResolver {
  const resolved = new WeakMap<Request, Promise<VerifiedSession | null>>();

  async function resolve(request: Request, bindings: CloudflareBindings): Promise<VerifiedSession | null> {
    const authenticated = await readAuthenticatedUpstream(createAuth(bindings), request);
    if (!authenticated) return null;
    const account = await readAccountAccessRow(bindings.DB, authenticated.session.userId);
    if (account === null || !["active", "suspended", "deleted"].includes(account.status)) {
      throw new Error("ACCOUNT_STATE_UNAVAILABLE");
    }
    const access = accountAccessOf(account);
    if (access === "unavailable") await deleteUserSessions(bindings.DB, authenticated.session.userId);
    if (access !== "active") return null;
    if (!isWithinSessionDeadlines(authenticated.session)) {
      await deleteSession(bindings.DB, authenticated.session.id, authenticated.session.userId);
      return null;
    }
    return { sessionId: authenticated.session.id, userId: authenticated.session.userId };
  }

  return (request, bindings) => {
    const known = resolved.get(request);
    if (known !== undefined) return known;
    const pending = resolve(request, bindings);
    resolved.set(request, pending);
    return pending;
  };
}

export interface AccountSession {
  readonly sessionId: string;
  readonly userId: string;
  readonly sessionCreatedAtMs: number;
  readonly access: Exclude<AccountAccess, "unavailable">;
}

export type AccountSessionResolver = (
  request: Request,
  bindings: CloudflareBindings,
) => Promise<AccountSession | null>;

export function createAccountSessionResolver(
  createAuth: (bindings: CloudflareBindings) => AuthRuntime,
): AccountSessionResolver {
  return async (request, bindings) => {
    const resolution = await resolveSession(createAuth(bindings), request, bindings.DB);
    if (resolution.kind !== "active" && resolution.kind !== "deletion_pending") return null;
    const { session } = resolution.authenticated;
    return {
      sessionId: session.id,
      userId: session.userId,
      sessionCreatedAtMs: session.createdAtMs,
      access: resolution.kind,
    };
  };
}
