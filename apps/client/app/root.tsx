import type { ReactNode } from "react";
import {
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useRouteError,
} from "react-router";

import { useThemePreference } from "./app-shell-hooks";
import { BRAND_MARK } from "./brand-mark";
import { THEME_DATASET_SCRIPT } from "./app-shell-model";
import { useClientErrorReports, useRenderErrorReport } from "./client-errors/hooks";
import { LaunchIntroBoundary } from "./launch-intro/launch-intro-boundary";
import { StoredDatasetScript } from "./platform/stored-dataset-script";
import { RenderErrorScreen } from "./render-error";
import "./fonts.css";
import "./tokens.css";
import "./styles.css";
import "./parts.css";
import "./motion.css";
import "./screen-transition.css";

export function Layout({ children }: { children: ReactNode }) {
  const { theme } = useThemePreference();
  useClientErrorReports();
  return (
    <html lang="ja" data-theme={theme} suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="preload" as="image" href={BRAND_MARK.src} type={BRAND_MARK.type} />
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
  return (
    <LaunchIntroBoundary>
      <Outlet />
    </LaunchIntroBoundary>
  );
}

export function ErrorBoundary() {
  useRenderErrorReport(useRouteError());
  return <RenderErrorScreen />;
}
