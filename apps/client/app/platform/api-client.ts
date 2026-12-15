export type HttpRequest = (input: string, init: RequestInit) => Promise<Response>;

export type AuthEndpoint =
  | "sign-up/email"
  | "send-verification-email"
  | "verify-email"
  | "sign-in/email"
  | "sign-out"
  | "revoke-all";

export function postAuth(endpoint: AuthEndpoint, body: object, request: HttpRequest = fetch): Promise<Response> {
  return request(`/api/auth/${endpoint}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function getSameOriginFile(url: string, signal: AbortSignal, request: HttpRequest = fetch): Promise<Response> {
  return request(url, { credentials: "same-origin", signal });
}
