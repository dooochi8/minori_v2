import type { AuthenticatedSessionResponse, PublicApiError } from "@minori/contracts";

import type { AuthRuntime } from "./auth.js";
import { readBoundedJson as readBoundedJsonBody } from "./transport/request-body.js";

export const MAX_AUTH_BODY_BYTES = 4_096;

export function errorBody(code: string, message: string): PublicApiError {
  return { code, message };
}

export function hasSameOrigin(
  request: Request,
  developmentOrigin?: string,
): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;

  try {
    const normalizedOrigin = new URL(origin).origin;
    return (
      normalizedOrigin === new URL(request.url).origin ||
      normalizedOrigin === developmentOrigin
    );
  } catch {
    return false;
  }
}

export async function readBoundedJson(request: Request, maxBytes = MAX_AUTH_BODY_BYTES): Promise<unknown> {
  return readBoundedJsonBody(request, maxBytes);
}

export function authRequestFrom(
  source: Request,
  path: string,
  body: unknown,
): Request {
  const url = new URL(source.url);
  url.pathname = path;
  url.search = "";
  const headers = new Headers(source.headers);
  headers.set("content-type", "application/json");
  headers.delete("content-length");

  return new Request(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

export function copySetCookie(upstream: Response, headers = new Headers()): Headers {
  const cookieHeaders = upstream.headers as Headers & {
    getSetCookie?: () => string[];
  };
  const setCookies = cookieHeaders.getSetCookie?.() ?? [];
  if (setCookies.length > 0) {
    for (const setCookie of setCookies) headers.append("set-cookie", setCookie);
  } else {
    const setCookie = upstream.headers.get("set-cookie");
    if (setCookie) headers.append("set-cookie", setCookie);
  }
  return headers;
}

export interface SignedInUpstream {
  response: AuthenticatedSessionResponse;
  userId: string;
  token: string;
}

export function signedInUpstream(value: unknown): SignedInUpstream | null {
  if (typeof value !== "object" || value === null) return null;
  const candidate = value as {
    token?: unknown;
    user?: {
      id?: unknown;
      emailVerified?: unknown;
      name?: unknown;
      email?: unknown;
    };
  };
  if (
    candidate.user?.emailVerified !== true ||
    typeof candidate.user.id !== "string" ||
    candidate.user.id.length === 0 ||
    typeof candidate.user.name !== "string" ||
    typeof candidate.user.email !== "string" ||
    typeof candidate.token !== "string"
  ) {
    return null;
  }
  return {
    response: {
      status: "authenticated",
      user: {
        id: candidate.user.id,
        name: candidate.user.name,
        email: candidate.user.email,
      },
    },
    userId: candidate.user.id,
    token: candidate.token,
  };
}

export async function clearSessionCookie(
  auth: AuthRuntime,
  source: Request,
): Promise<Headers> {
  const upstream = await auth.handler(
    authRequestFrom(source, "/api/auth/sign-out", {}),
  );
  return copySetCookie(upstream, new Headers({ "content-type": "application/json" }));
}
