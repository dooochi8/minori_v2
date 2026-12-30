import { isRecord, matchNativeBridgeOperation, NATIVE_BRIDGE_PLUGIN, type NativeBridgeMatch } from "@minori/contracts";

export type ApiFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface NativeHttpRequest {
  readonly requestId: string;
  readonly operation: string;
  readonly params: Readonly<Record<string, string>>;
  readonly query: Readonly<Record<string, string>>;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
}

export interface NativeHttpResponse {
  readonly status: number;
  readonly body: string;
}

export interface NativeHttpPlugin {
  request(options: NativeHttpRequest): Promise<NativeHttpResponse>;
  cancel(options: { readonly requestId: string }): Promise<void>;
}

export type NativeBridgeFailure =
  | "unsupported_input"
  | "operation_not_allowed"
  | "header_not_allowed"
  | "body_not_allowed"
  | "plugin_unavailable"
  | "native_rejected"
  | "response_invalid";

export class NativeBridgeError extends TypeError {
  constructor(readonly failure: NativeBridgeFailure) {
    super(`native bridge: ${failure}`);
    this.name = "NativeBridgeError";
  }
}

type PageLocation = Pick<Location, "protocol" | "host">;

export interface ApiFetchEnvironment {
  readonly location: PageLocation | undefined;
  readonly webFetch: ApiFetch;
  readonly loadNativeHttp: () => Promise<NativeHttpPlugin>;
  readonly createRequestId: () => string;
}

const NATIVE_PAGE_PROTOCOL = "capacitor:";
const IGNORED_HEADERS = new Set(["accept"]);

function isNativePage(location: PageLocation | undefined): location is PageLocation {
  return location?.protocol === NATIVE_PAGE_PROTOCOL;
}

function abortError(): DOMException {
  return new DOMException("The operation was aborted.", "AbortError");
}

function requestPath(input: RequestInfo | URL, page: PageLocation): URL {
  if (typeof input !== "string" && !(input instanceof URL)) throw new NativeBridgeError("unsupported_input");
  const url = new URL(input, `${page.protocol}//${page.host}`);
  if (url.protocol !== page.protocol || url.host !== page.host || url.username !== "" || url.password !== "" || url.hash !== "") {
    throw new NativeBridgeError("operation_not_allowed");
  }
  return url;
}

function bridgeHeaders(match: NativeBridgeMatch, init: RequestInit | undefined): Record<string, string> {
  const allowed = new Set<string>(match.operation.headers);
  const headers: Record<string, string> = {};
  for (const [name, value] of new Headers(init?.headers)) {
    if (IGNORED_HEADERS.has(name)) continue;
    if (name === "content-type") {
      if (match.operation.body === "none" || value.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") {
        throw new NativeBridgeError("header_not_allowed");
      }
      continue;
    }
    if (!allowed.has(name)) throw new NativeBridgeError("header_not_allowed");
    headers[name] = value;
  }
  return headers;
}

function bridgeBody(match: NativeBridgeMatch, init: RequestInit | undefined): string | undefined {
  const body = init?.body;
  const absent = body === undefined || body === null;
  if (match.operation.body === "none") {
    if (!absent) throw new NativeBridgeError("body_not_allowed");
    return undefined;
  }
  if (absent && match.operation.body === "optional-json") return undefined;
  if (typeof body !== "string") throw new NativeBridgeError("body_not_allowed");
  return body;
}

function bridgeResponse(value: unknown): Response {
  if (!isRecord(value)) throw new NativeBridgeError("response_invalid");
  const { status, body } = value;
  if (typeof status !== "number" || !Number.isInteger(status) || status < 200 || status > 599 || typeof body !== "string") {
    throw new NativeBridgeError("response_invalid");
  }
  return new Response(body, { status, headers: { "content-type": "application/json" } });
}

async function sendThroughBridge(
  environment: ApiFetchEnvironment,
  page: PageLocation,
  input: RequestInfo | URL,
  init: RequestInit | undefined,
): Promise<Response> {
  const signal = init?.signal ?? undefined;
  if (signal?.aborted) throw abortError();
  const url = requestPath(input, page);
  const match = matchNativeBridgeOperation((init?.method ?? "GET").toUpperCase(), url.pathname, url.searchParams);
  if (match === null) throw new NativeBridgeError("operation_not_allowed");
  const headers = bridgeHeaders(match, init);
  const body = bridgeBody(match, init);
  let plugin: NativeHttpPlugin;
  try {
    plugin = await environment.loadNativeHttp();
  } catch {
    throw new NativeBridgeError("plugin_unavailable");
  }
  if (signal?.aborted) throw abortError();
  const requestId = environment.createRequestId();
  const request: NativeHttpRequest = {
    requestId,
    operation: match.operation.id,
    params: match.params,
    query: match.query,
    headers,
    ...(body === undefined ? {} : { body }),
  };
  return new Promise<Response>((resolve, reject) => {
    const onAbort = () => {
      reject(abortError());
      void plugin.cancel({ requestId }).catch(() => undefined);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    plugin.request(request).then(
      (value) => {
        signal?.removeEventListener("abort", onAbort);
        try {
          resolve(bridgeResponse(value));
        } catch (error) {
          reject(error);
        }
      },
      () => {
        signal?.removeEventListener("abort", onAbort);
        reject(new NativeBridgeError("native_rejected"));
      },
    );
  });
}

export function createApiFetch(environment: ApiFetchEnvironment): ApiFetch {
  return (input, init) => {
    const location = environment.location;
    if (!isNativePage(location)) return environment.webFetch(input, init);
    return sendThroughBridge(environment, location, input, init);
  };
}

type CapacitorCore = Pick<typeof import("@capacitor/core"), "Capacitor" | "registerPlugin">;

export function createNativeHttpLoader(loadCore: () => Promise<CapacitorCore>): () => Promise<NativeHttpPlugin> {
  let nativeHttp: Promise<NativeHttpPlugin> | undefined;
  const register = async (): Promise<NativeHttpPlugin> => {
    const { Capacitor, registerPlugin } = await loadCore();
    if (!Capacitor.isPluginAvailable(NATIVE_BRIDGE_PLUGIN)) throw new NativeBridgeError("plugin_unavailable");
    const plugin = registerPlugin<NativeHttpPlugin>(NATIVE_BRIDGE_PLUGIN);
    return { request: (options) => plugin.request(options), cancel: (options) => plugin.cancel(options) };
  };
  return () => {
    nativeHttp ??= register().catch((error: unknown) => {
      nativeHttp = undefined;
      throw error;
    });
    return nativeHttp;
  };
}

export const apiFetch: ApiFetch = createApiFetch({
  location: globalThis.location,
  webFetch: (input, init) => fetch(input, init),
  loadNativeHttp: createNativeHttpLoader(() => import("@capacitor/core")),
  createRequestId: () => crypto.randomUUID(),
});
