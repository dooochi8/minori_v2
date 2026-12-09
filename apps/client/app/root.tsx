import type { ReactNode } from "react";
import {
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
} from "react-router";

import { useThemePreference } from "./app-shell-hooks";
import { themeBeforeScriptsSource } from "./app-shell-model";
import { LaunchIntro } from "./launch-intro/launch-intro";
import { useLaunchIntro } from "./launch-intro/launch-intro-hooks";
import { RenderErrorScreen } from "./render-error";
import "./styles.css";

export function Layout({ children }: { children: ReactNode }) {
  const { theme } = useThemePreference();
  return (
    <html lang="ja" data-theme={theme} suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <script dangerouslySetInnerHTML={{ __html: themeBeforeScriptsSource() }} />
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
  const intro = useLaunchIntro();
  return (
    <>
      <div className="launch-intro-host" inert={intro.kind !== "none"}>
        <Outlet />
      </div>
      {intro.kind === "none" ? null : <LaunchIntro kind={intro.kind} onFinish={intro.finish} />}
    </>
  );
}

export function ErrorBoundary() {
  return <RenderErrorScreen />;
}
