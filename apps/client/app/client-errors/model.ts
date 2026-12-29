import {
  CLIENT_ERROR_REPORT_PATH,
  isClientErrorName,
  isClientErrorScreen,
  type ClientErrorKind,
  type ClientErrorReport,
  type ClientErrorScreen,
} from "@minori/contracts";
import { apiFetch } from "../platform/api-fetch.js";

export const CLIENT_ERROR_REPORTS_PER_VISIT = 5;

const ROUTE_ID_PREFIX = "routes/";
const MODULE_LOAD_FAILURE = /dynamically imported module|importing a module script failed/iu;
const BENIGN_WINDOW_MESSAGES = /^ResizeObserver loop/u;

export function clientErrorScreen(routeId: string | undefined): ClientErrorScreen {
  if (routeId === undefined || !routeId.startsWith(ROUTE_ID_PREFIX)) return "unknown";
  const screen = routeId.slice(ROUTE_ID_PREFIX.length);
  return isClientErrorScreen(screen) ? screen : "unknown";
}

export function classifyClientError(value: unknown): ClientErrorKind {
  if (!(value instanceof Error) && !(typeof DOMException !== "undefined" && value instanceof DOMException)) return "non_error";
  if (value.name === "TypeError" && MODULE_LOAD_FAILURE.test(value.message)) return "module_load";
  return isClientErrorName(value.name) ? value.name : "other";
}

export function classifyRouteError(value: unknown, isRouteResponse: boolean): ClientErrorKind {
  return isRouteResponse ? "route_response" : classifyClientError(value);
}

export type ClientErrorRequest = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export function sendClientErrorReport(report: ClientErrorReport, request: ClientErrorRequest = apiFetch): Promise<unknown> {
  return request(CLIENT_ERROR_REPORT_PATH, {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    keepalive: true,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(report),
  });
}

export type SendClientErrorReport = (report: ClientErrorReport) => Promise<unknown>;

export interface ClientErrorReporter {
  readonly report: (report: ClientErrorReport) => boolean;
  readonly startVisit: () => void;
}

export function createClientErrorReporter(send: SendClientErrorReport, limit: number = CLIENT_ERROR_REPORTS_PER_VISIT): ClientErrorReporter {
  const sent = new Set<string>();
  return {
    report: (report) => {
      const key = JSON.stringify([report.source, report.kind, report.screen]);
      if (sent.has(key) || sent.size >= limit) return false;
      sent.add(key);
      Promise.resolve().then(() => send(report)).catch(() => undefined);
      return true;
    },
    startVisit: () => sent.clear(),
  };
}

export function listenForClientErrors(
  target: Window,
  reporter: ClientErrorReporter,
  currentScreen: () => ClientErrorScreen,
  signal: AbortSignal,
): void {
  target.addEventListener("error", (event) => {
    if (event.error === null && BENIGN_WINDOW_MESSAGES.test(event.message)) return;
    reporter.report({ source: "window_error", kind: classifyClientError(event.error), screen: currentScreen() });
  }, { signal });
  target.addEventListener("unhandledrejection", (event) => {
    reporter.report({ source: "unhandled_rejection", kind: classifyClientError(event.reason), screen: currentScreen() });
  }, { signal });
}

export const clientErrorReporter: ClientErrorReporter = createClientErrorReporter((report) => sendClientErrorReport(report));
