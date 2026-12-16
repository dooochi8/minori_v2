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

export async function hasActiveAccount(database: D1Database, userId: string): Promise<boolean> {
  const state = await database
    .prepare("SELECT status FROM user_account_states WHERE user_id = ?")
    .bind(userId)
    .first<{ status: string }>();
  return state?.status === "active";
}

export async function deleteUserSessions(database: D1Database, userId: string): Promise<void> {
  await database.prepare("DELETE FROM session WHERE user_id = ?").bind(userId).run();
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


export async function hasActiveAccountByEmail(database: D1Database, email: string): Promise<boolean> {
  const state = await database
    .prepare("SELECT s.status FROM user u JOIN user_account_states s ON s.user_id = u.id WHERE u.email = ?")
    .bind(email)
    .first<{ status: string }>();
  return state?.status === "active";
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
  | { readonly kind: "active"; readonly authenticated: AuthenticatedUpstream }
  | { readonly kind: "signed_out" | "inactive" | "expired" };

export async function resolveSession(
  auth: AuthRuntime,
  request: Request,
  database: D1Database,
): Promise<SessionResolution> {
  const authenticated = await readAuthenticatedUpstream(auth, request);
  if (!authenticated) return { kind: "signed_out" };
  const { session } = authenticated;
  if (!(await hasActiveAccount(database, session.userId))) {
    await deleteUserSessions(database, session.userId);
    return { kind: "inactive" };
  }
  if (!isWithinSessionDeadlines(session)) {
    await deleteSession(database, session.id, session.userId);
    return { kind: "expired" };
  }
  return { kind: "active", authenticated };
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
    const account = await bindings.DB
      .prepare("SELECT status FROM user_account_states WHERE user_id = ?")
      .bind(authenticated.session.userId)
      .first<{ status: string }>();
    if (account === null || !["active", "suspended", "deleted"].includes(account.status)) {
      throw new Error("ACCOUNT_STATE_UNAVAILABLE");
    }
    if (account.status !== "active") {
      await deleteUserSessions(bindings.DB, authenticated.session.userId);
      return null;
    }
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
