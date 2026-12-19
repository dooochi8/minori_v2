import {
  CLIENT_ERROR_REPORT_PATH,
  isClientErrorName,
  type ClientErrorKind,
  type ClientErrorReport,
  type ClientErrorScreen,
} from "@minori/contracts";

export const CLIENT_ERROR_REPORTS_PER_PAGE = 5;

const MODULE_LOAD_FAILURE = /dynamically imported module|importing a module script failed/iu;

const TOP_LEVEL_SCREENS: Readonly<Record<string, ClientErrorScreen>> = {
  login: "login",
  register: "register",
  settings: "settings",
  usage: "usage",
  members: "members",
  ops: "ops",
  "garden-application": "garden-application",
  "image-prep": "image-prep",
  runs: "runs",
  shared: "shared",
  "verify-email": "verify-email",
  support: "support",
};

const AI_SCREENS: Readonly<Record<string, ClientErrorScreen>> = {
  mail: "mail",
  seisaku: "seisaku",
  nurie: "nurie",
  illust: "illust",
  youroku: "youroku",
  geki: "geki",
  "shared-form": "shared-form",
};

const DETAIL_SCREENS: Readonly<Record<string, ClientErrorScreen>> = {
  invitation: "invitation",
  runs: "run",
  shared: "shared-artifact",
  legal: "legal",
};

function lookup(table: Readonly<Record<string, ClientErrorScreen>>, key: string): ClientErrorScreen {
  return Object.hasOwn(table, key) ? table[key] ?? "not-found" : "not-found";
}

export function clientErrorScreen(pathname: string): ClientErrorScreen {
  const [first, second, ...rest] = pathname.split("/").filter((segment) => segment.length > 0);
  if (first === undefined) return "home";
  if (rest.length > 0) return "not-found";
  if (second === undefined) return lookup(TOP_LEVEL_SCREENS, first);
  return lookup(first === "ai" ? AI_SCREENS : DETAIL_SCREENS, first === "ai" ? second : first);
}

export function classifyClientError(value: unknown): ClientErrorKind {
  if (!(value instanceof Error) && !(typeof DOMException !== "undefined" && value instanceof DOMException)) return "non_error";
  if (value.name === "TypeError" && MODULE_LOAD_FAILURE.test(value.message)) return "module_load";
  return isClientErrorName(value.name) ? value.name : "other";
}

export type SendClientErrorReport = (report: ClientErrorReport) => Promise<unknown>;

export type ClientErrorRequest = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export function sendClientErrorReport(report: ClientErrorReport, request: ClientErrorRequest = fetch): Promise<unknown> {
  return request(CLIENT_ERROR_REPORT_PATH, {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    keepalive: true,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(report),
  });
}

export type ClientErrorReporter = (report: ClientErrorReport) => boolean;

export function createClientErrorReporter(send: SendClientErrorReport, limit: number = CLIENT_ERROR_REPORTS_PER_PAGE): ClientErrorReporter {
  const sent = new Set<string>();
  return (report) => {
    const key = JSON.stringify([report.source, report.kind, report.screen]);
    if (sent.has(key) || sent.size >= limit) return false;
    sent.add(key);
    Promise.resolve().then(() => send(report)).catch(() => undefined);
    return true;
  };
}

export function listenForClientErrors(target: Window, report: ClientErrorReporter, signal: AbortSignal): void {
  target.addEventListener("error", (event) => {
    report({ source: "window_error", kind: classifyClientError(event.error), screen: clientErrorScreen(target.location.pathname) });
  }, { signal });
  target.addEventListener("unhandledrejection", (event) => {
    report({ source: "unhandled_rejection", kind: classifyClientError(event.reason), screen: clientErrorScreen(target.location.pathname) });
  }, { signal });
}

export const reportClientError: ClientErrorReporter = createClientErrorReporter((report) => sendClientErrorReport(report));
