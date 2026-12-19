import type { ReactNode } from "react";
import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useLocation,
  useRouteError,
} from "react-router";

import { useThemePreference } from "./app-shell-hooks";
import { THEME_DATASET_SCRIPT } from "./app-shell-model";
import { classifyClientError, clientErrorScreen, listenForClientErrors, reportClientError } from "./client-errors/model";
import { LaunchIntroBoundary } from "./launch-intro/launch-intro-boundary";
import { StoredDatasetScript } from "./platform/stored-dataset-script";
import { useKeyedSubscription } from "./platform/use-keyed-subscription";
import { RenderErrorScreen } from "./render-error";
import "./fonts.css";
import "./tokens.css";
import "./styles.css";
import "./parts.css";
import "./motion.css";

export function Layout({ children }: { children: ReactNode }) {
  const { theme } = useThemePreference();
  return (
    <html lang="ja" data-theme={theme} suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <StoredDatasetScript {...THEME_DATASET_SCRIPT} />
        <Meta />
        <Links />
      </head>
      <body>
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  useKeyedSubscription("client-error-listeners", (signal) => listenForClientErrors(window, reportClientError, signal));
  return (
    <LaunchIntroBoundary>
      <Outlet />
    </LaunchIntroBoundary>
  );
}

export function ErrorBoundary() {
  const error = useRouteError();
  const { pathname } = useLocation();
  useKeyedSubscription("client-render-error", () => {
    reportClientError({
      source: "render",
      kind: isRouteErrorResponse(error) ? "route_response" : classifyClientError(error),
      screen: clientErrorScreen(pathname),
    });
  });
  return <RenderErrorScreen />;
}
