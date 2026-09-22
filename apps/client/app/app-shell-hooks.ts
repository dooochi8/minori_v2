import { useCallback, useEffect, useRef, useState } from "react";

import {
  createSessionAttemptGuard,
  readThemePreference,
  restoreSession,
  writeThemePreference,
  type SessionState,
  type ThemePreference,
} from "./app-shell-model";

export function useSession() {
  const [state, setState] = useState<SessionState>({ kind: "restoring" });
  const attemptGuardRef = useRef(createSessionAttemptGuard());
  const controllerRef = useRef<AbortController | null>(null);

  const refresh = useCallback(() => {
    const attempt = attemptGuardRef.current.begin();
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setState({ kind: "restoring" });

    void restoreSession(fetch, controller.signal)
      .then((nextState) => {
        if (attemptGuardRef.current.isCurrent(attempt) && !controller.signal.aborted) {
          setState(nextState);
        }
      })
      .catch((error: unknown) => {
        if (
          attemptGuardRef.current.isCurrent(attempt) &&
          !controller.signal.aborted &&
          !(error instanceof DOMException && error.name === "AbortError")
        ) {
          setState({
            kind: "error",
            message: "Sessionを確認できませんでした。接続を確認して再度お試しください。",
          });
        }
      });
  }, []);

  const markSignedOut = useCallback((message: string) => {
    attemptGuardRef.current.invalidate();
    controllerRef.current?.abort();
    setState({ kind: "signed_out", message });
  }, []);

  useEffect(() => {
    refresh();
    return () => {
      attemptGuardRef.current.invalidate();
      controllerRef.current?.abort();
    };
  }, [refresh]);

  return { state, refresh, markSignedOut };
}

export function useThemePreference() {
  const [theme, setThemeState] = useState<ThemePreference>(() =>
    typeof window === "undefined"
      ? "system"
      : readThemePreference(() => window.localStorage),
  );

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    writeThemePreference(() => window.localStorage, theme);
  }, [theme]);

  return { theme, setTheme: setThemeState };
}
