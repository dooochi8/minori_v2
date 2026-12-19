import { isRouteErrorResponse, useLocation, useMatches } from "react-router";

import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { useLatest } from "../platform/use-latest.js";
import { classifyRouteError, clientErrorReporter, clientErrorScreen, listenForClientErrors } from "./model.js";

function useCurrentClientErrorScreen() {
  return clientErrorScreen(useMatches().at(-1)?.id);
}

export function useClientErrorReports(): void {
  const screen = useLatest(useCurrentClientErrorScreen());
  const { key } = useLocation();
  useKeyedSubscription(`client-error-visit:${key}`, () => clientErrorReporter.startVisit());
  useKeyedSubscription("client-error-listeners", (signal) => {
    listenForClientErrors(window, clientErrorReporter, () => screen.current, signal);
  });
}

export function useRenderErrorReport(error: unknown): void {
  const screen = useCurrentClientErrorScreen();
  const kind = classifyRouteError(error, isRouteErrorResponse(error));
  useKeyedSubscription(`client-render-error:${screen}:${kind}`, () => {
    clientErrorReporter.report({ source: "render", kind, screen });
  });
}
