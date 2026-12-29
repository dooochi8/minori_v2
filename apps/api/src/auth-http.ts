import { isRecord, type AuthenticatedSessionResponse, type PublicApiError, type SignedOutResponse } from "@minori/contracts";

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

export const NO_STORE_HEADERS = { "cache-control": "no-store", pragma: "no-cache" } as const;
export const SIGNED_OUT_RESPONSE = { status: "signed_out" } as const satisfies SignedOutResponse;

const SESSION_COOKIE_SUFFIX = "better-auth.session_token";

function setCookieValues(headers: Headers): string[] {
  const values = headers.getSetCookie();
  if (values.length > 0) return values;
  const single = headers.get("set-cookie");
  return single ? [single] : [];
}

export function copySetCookie(upstream: Response, headers = new Headers()): Headers {
  for (const setCookie of setCookieValues(upstream.headers)) headers.append("set-cookie", setCookie);
  return headers;
}

export function issuedSessionToken(headers: Headers): string | null {
  for (const header of setCookieValues(headers)) {
    const pair = header.split(";", 1)[0] ?? "";
    const separator = pair.indexOf("=");
    if (separator < 0 || !pair.slice(0, separator).trim().endsWith(SESSION_COOKIE_SUFFIX)) continue;
    try {
      const token = decodeURIComponent(pair.slice(separator + 1)).split(".", 1)[0] ?? "";
      return token.length > 0 ? token : null;
    } catch {
      return null;
    }
  }
  return null;
}

export function expiredCookies(headers: Headers): Headers {
  const expired = new Headers();
  for (const header of setCookieValues(headers)) {
    const [pair = "", ...attributes] = header.split(";");
    const name = pair.split("=", 1)[0]?.trim() ?? "";
    if (name.length === 0) continue;
    const kept = attributes
      .map((attribute) => attribute.trim())
      .filter((attribute) => /^(path|domain|secure|httponly|samesite)\b/iu.test(attribute));
    expired.append("set-cookie", [`${name}=`, "Max-Age=0", ...kept].join("; "));
  }
  return expired;
}

export interface SignedInUpstream {
  response: AuthenticatedSessionResponse;
  userId: string;
  token: string;
}

export function signedInUpstream(value: unknown): SignedInUpstream | null {
  if (!isRecord(value) || !isRecord(value.user)) return null;
  const { token, user } = value;
  if (
    user.emailVerified !== true ||
    typeof user.id !== "string" ||
    user.id.length === 0 ||
    typeof user.name !== "string" ||
    typeof user.email !== "string" ||
    typeof token !== "string"
  ) {
    return null;
  }
  return {
    response: {
      status: "authenticated",
      user: { id: user.id, name: user.name, email: user.email },
    },
    userId: user.id,
    token,
  };
}

export type SignInUpstream =
  | { readonly kind: "signed_in"; readonly signedIn: SignedInUpstream }
  | { readonly kind: "two_factor_required" }
  | { readonly kind: "invalid" };

export function parseSignInUpstream(value: unknown): SignInUpstream {
  if (isRecord(value) && value.twoFactorRedirect === true) return { kind: "two_factor_required" };
  const signedIn = signedInUpstream(value);
  return signedIn ? { kind: "signed_in", signedIn } : { kind: "invalid" };
}

export function isAuthUpstreamOutage(upstream: Response): boolean {
  return upstream.status >= 500;
}

export function upstreamRetryAfter(upstream: Response): string | null {
  return upstream.status === 429 ? upstream.headers.get("x-retry-after") : null;
}

export async function upstreamErrorCode(upstream: Response): Promise<string | null> {
  try {
    const body: unknown = await upstream.json();
    return isRecord(body) && typeof body.code === "string" ? body.code : null;
  } catch {
    return null;
  }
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
