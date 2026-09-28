import { useCallback, useEffect, useRef, useState } from "react";

import {
  createSessionAttemptGuard,
  getSharedSessionActivityTracker,
  readThemePreference,
  resetSharedSessionActivityTracker,
  restoreSession,
  shouldApplySessionActivityResult,
  writeThemePreference,
  type SessionActivityResult,
  type SessionState,
  type ThemePreference,
} from "./app-shell-model";

export function useSession() {
  const [state, setState] = useState<SessionState>({ kind: "restoring" });
  const attemptGuardRef = useRef(createSessionAttemptGuard());
  const activityGuardRef = useRef(createSessionAttemptGuard());
  const activityTrackerRef = useRef<ReturnType<typeof getSharedSessionActivityTracker> | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  const refresh = useCallback(() => {
    const attempt = attemptGuardRef.current.begin();
    activityGuardRef.current.invalidate();
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setState({ kind: "restoring" });

    void restoreSession(fetch, controller.signal)
      .then((nextState) => {
        if (attemptGuardRef.current.isCurrent(attempt) && !controller.signal.aborted) {
          if (nextState.kind === "authenticated") {
            activityTrackerRef.current = getSharedSessionActivityTracker(
              nextState.session.user.email,
            );
          } else if (nextState.kind === "signed_out") {
            activityTrackerRef.current = null;
            resetSharedSessionActivityTracker();
          }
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
    activityGuardRef.current.invalidate();
    controllerRef.current?.abort();
    activityTrackerRef.current = null;
    resetSharedSessionActivityTracker();
    setState({ kind: "signed_out", message });
  }, []);

  const recordActivity = useCallback(async (): Promise<SessionActivityResult> => {
    const tracker = activityTrackerRef.current;
    if (!tracker) return "failed";

    const attempt = activityGuardRef.current.begin();
    const trackerGeneration = tracker.getGeneration();
    const result = await tracker.record(fetch, trackerGeneration);
    if (shouldApplySessionActivityResult(
      result,
      activityGuardRef.current.isCurrent(attempt),
      activityTrackerRef.current === tracker,
      tracker.isGenerationCurrent(trackerGeneration),
    )) {
      markSignedOut("Sessionの有効期限が切れました。ログインし直してください。");
    }
    return result;
  }, [markSignedOut]);

  useEffect(() => {
    refresh();
    return () => {
      attemptGuardRef.current.invalidate();
      activityGuardRef.current.invalidate();
      controllerRef.current?.abort();
    };
  }, [refresh]);

  return { state, refresh, markSignedOut, recordActivity };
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
