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
import {
  getSharedOfflineDraftLifecycle,
  type OfflineDraftLifecycleResult,
} from "./offline-lifecycle";

const OFFLINE_CLEANUP_ERROR_MESSAGE =
  "端末の下書きを安全に消去できませんでした。保存領域を確認して、もう一度お試しください。";

function cleanupSucceeded(result: OfflineDraftLifecycleResult): result is Extract<
  OfflineDraftLifecycleResult,
  { readonly ok: true }
> {
  return result.ok;
}

export function useSession() {
  const [state, setState] = useState<SessionState>({ kind: "restoring" });
  const attemptGuardRef = useRef(createSessionAttemptGuard());
  const activityGuardRef = useRef(createSessionAttemptGuard());
  const activityTrackerRef = useRef<ReturnType<typeof getSharedSessionActivityTracker> | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const lifecycleRef = useRef(getSharedOfflineDraftLifecycle());
  const currentUserIdRef = useRef<string | null>(null);

  const applySignedOut = useCallback(async (
    message: string,
    attempt: number,
  ): Promise<boolean> => {
    const cleanup = await lifecycleRef.current.clearForLogout(currentUserIdRef.current ?? undefined);
    if (!attemptGuardRef.current.isCurrent(attempt)) return false;
    if (!cleanupSucceeded(cleanup)) {
      setState({ kind: "cleanup_failed", message: OFFLINE_CLEANUP_ERROR_MESSAGE });
      return false;
    }
    currentUserIdRef.current = null;
    activityTrackerRef.current = null;
    resetSharedSessionActivityTracker();
    setState({ kind: "signed_out", message });
    return true;
  }, []);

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
            void lifecycleRef.current.activate(nextState.session.user.id).then((cleanup) => {
              if (!attemptGuardRef.current.isCurrent(attempt) || controller.signal.aborted) return;
              if (!cleanupSucceeded(cleanup)) {
                setState({ kind: "cleanup_failed", message: OFFLINE_CLEANUP_ERROR_MESSAGE });
                return;
              }
              currentUserIdRef.current = nextState.session.user.id;
              activityTrackerRef.current = getSharedSessionActivityTracker(
                nextState.session.user.id,
              );
              setState(nextState);
            });
            return;
          }
          if (nextState.kind === "signed_out") {
            void applySignedOut(nextState.message ?? "", attempt);
            return;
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
  }, [applySignedOut]);

  const markSignedOut = useCallback((message: string) => {
    const attempt = attemptGuardRef.current.begin();
    activityGuardRef.current.invalidate();
    controllerRef.current?.abort();
    activityTrackerRef.current = null;
    resetSharedSessionActivityTracker();
    return applySignedOut(message, attempt);
  }, [applySignedOut]);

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
