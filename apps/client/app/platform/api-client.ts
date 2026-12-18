import type { RegistrationInput, SignInInput } from "@minori/contracts";
import { apiFetch } from "./api-fetch.js";

type ApiRequest = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

interface AuthRequestBodies {
  readonly "sign-up/email": RegistrationInput;
  readonly "send-verification-email": { readonly email: string; readonly returnTo: string };
  readonly "verify-email": { readonly token: string; readonly returnTo: string };
  readonly "sign-in/email": SignInInput;
  readonly "sign-out": Record<string, never>;
  readonly "revoke-all": { readonly password: string };
}

export type AuthEndpoint = keyof AuthRequestBodies;

export function postAuth<E extends AuthEndpoint>(endpoint: E, body: AuthRequestBodies[E], request: ApiRequest = apiFetch): Promise<Response> {
  return request(`/api/auth/${endpoint}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function getSameOriginFile(path: `/${string}`, signal: AbortSignal, request: ApiRequest = apiFetch): Promise<Response> {
  return request(path, { credentials: "same-origin", signal });
}
