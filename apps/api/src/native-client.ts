import { NATIVE_CLIENT_HEADER, NATIVE_CLIENT_ID } from "@minori/contracts";
import { hasSameOrigin } from "./auth-http.js";

const BROWSER_CONTEXT_HEADERS = ["cookie", "origin", "sec-fetch-site", "sec-fetch-mode"] as const;

export type ClientChannelRejection =
  | "BEARER_REQUIRES_NATIVE_CLIENT"
  | "NATIVE_CLIENT_UNKNOWN"
  | "NATIVE_CLIENT_BROWSER_CONTEXT";

export type ClientChannel =
  | { readonly kind: "web" }
  | { readonly kind: "native" }
  | { readonly kind: "rejected"; readonly code: ClientChannelRejection };

export function clientChannel(request: Request): ClientChannel {
  const marker = request.headers.get(NATIVE_CLIENT_HEADER);
  if (marker === null) {
    return request.headers.has("authorization")
      ? { kind: "rejected", code: "BEARER_REQUIRES_NATIVE_CLIENT" }
      : { kind: "web" };
  }
  if (marker !== NATIVE_CLIENT_ID) return { kind: "rejected", code: "NATIVE_CLIENT_UNKNOWN" };
  if (BROWSER_CONTEXT_HEADERS.some((name) => request.headers.has(name))) {
    return { kind: "rejected", code: "NATIVE_CLIENT_BROWSER_CONTEXT" };
  }
  return { kind: "native" };
}

export function isNativeClientRequest(request: Request): boolean {
  return clientChannel(request).kind === "native";
}

export function isTrustedRequestSource(request: Request, developmentOrigin?: string): boolean {
  return isNativeClientRequest(request) || hasSameOrigin(request, developmentOrigin);
}

export function issuedBearerSession(signedToken: string | null): string | null {
  if (signedToken === null) return null;
  try {
    const session = decodeURIComponent(signedToken).split(".", 1)[0] ?? "";
    return session.length > 0 ? session : null;
  } catch {
    return null;
  }
}
