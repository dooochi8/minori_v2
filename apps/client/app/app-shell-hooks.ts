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
  type OfflineDraftLifecycleTicket,
  type OfflineDraftLifecycleTicketResult,
} from "./offline-lifecycle";

const OFFLINE_CLEANUP_ERROR_MESSAGE =
  "端末の下書きを安全に消去できませんでした。保存領域を確認して、もう一度お試しください。";

function cleanupSucceeded(result: OfflineDraftLifecycleResult): result is Extract<
  OfflineDraftLifecycleResult,
  { readonly ok: true }
> {
  return result.ok;
}

function ticketSucceeded(
  result: OfflineDraftLifecycleTicketResult,
): result is Extract<OfflineDraftLifecycleTicketResult, { readonly ok: true }> {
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
    ticketInput?: OfflineDraftLifecycleTicket,
  ): Promise<boolean> => {
    let ticket = ticketInput;
    if (ticket === undefined) {
      const captured = await lifecycleRef.current.captureTicket();
      if (!attemptGuardRef.current.isCurrent(attempt)) return false;
      if (!ticketSucceeded(captured)) {
        setState({ kind: "cleanup_failed", message: OFFLINE_CLEANUP_ERROR_MESSAGE });
        return false;
      }
      ticket = captured.ticket;
    }
    const cleanup = await lifecycleRef.current.clearForLogout(
      currentUserIdRef.current ?? undefined,
      ticket,
    );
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

    void (async () => {
      const captured = await lifecycleRef.current.captureTicket();
      if (!attemptGuardRef.current.isCurrent(attempt) || controller.signal.aborted) return;
      if (!ticketSucceeded(captured)) {
        setState({ kind: "cleanup_failed", message: OFFLINE_CLEANUP_ERROR_MESSAGE });
        return;
      }
      const nextState = await restoreSession(fetch, controller.signal);
      if (!attemptGuardRef.current.isCurrent(attempt) || controller.signal.aborted) return;
      if (nextState.kind === "authenticated") {
        const activation = await lifecycleRef.current.activate(
          nextState.session.user.id,
          captured.ticket,
        );
        if (!attemptGuardRef.current.isCurrent(attempt) || controller.signal.aborted) return;
        if (!cleanupSucceeded(activation)) {
          setState({ kind: "cleanup_failed", message: OFFLINE_CLEANUP_ERROR_MESSAGE });
          return;
        }
        currentUserIdRef.current = nextState.session.user.id;
        activityTrackerRef.current = getSharedSessionActivityTracker(
          nextState.session.user.id,
        );
        setState(nextState);
        return;
      }
      if (nextState.kind === "signed_out") {
        await applySignedOut(nextState.message ?? "", attempt, captured.ticket);
        return;
      }
      setState(nextState);
    })().catch((error: unknown) => {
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

  const markSignedOut = useCallback((
    message: string,
    ticket?: OfflineDraftLifecycleTicket,
  ) => {
    const attempt = attemptGuardRef.current.begin();
    activityGuardRef.current.invalidate();
    controllerRef.current?.abort();
    activityTrackerRef.current = null;
    resetSharedSessionActivityTracker();
    return applySignedOut(message, attempt, ticket);
  }, [applySignedOut]);

  const recordActivity = useCallback(async (): Promise<SessionActivityResult> => {
    const tracker = activityTrackerRef.current;
    if (!tracker) return "failed";

    const attempt = activityGuardRef.current.begin();
    const trackerGeneration = tracker.getGeneration();
    const captured = await lifecycleRef.current.captureTicket();
    if (!ticketSucceeded(captured)) {
      if (
        activityGuardRef.current.isCurrent(attempt) &&
        activityTrackerRef.current === tracker
      ) {
        setState({ kind: "cleanup_failed", message: OFFLINE_CLEANUP_ERROR_MESSAGE });
      }
      return "failed";
    }
    const result = await tracker.record(fetch, trackerGeneration);
    if (shouldApplySessionActivityResult(
      result,
      activityGuardRef.current.isCurrent(attempt),
      activityTrackerRef.current === tracker,
      tracker.isGenerationCurrent(trackerGeneration),
    )) {
      markSignedOut(
        "Sessionの有効期限が切れました。ログインし直してください。",
        captured.ticket,
      );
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
