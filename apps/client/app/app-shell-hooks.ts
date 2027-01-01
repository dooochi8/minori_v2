import { useCallback, useRef, useState, useSyncExternalStore } from "react";

import {
  createSessionAttemptGuard,
  createThemeStore,
  getSharedSessionActivityTracker,
  resetSharedSession,
  SESSION_ERROR_MESSAGE,
  SESSION_EXPIRED_MESSAGE,
  restoreSession,
  sharedSessionMemory,
  shouldApplySessionActivityResult,
  type SessionActivityResult,
  type SessionState,
  type ThemePreference,
} from "./app-shell-model";
import {
  OFFLINE_CLEANUP_ERROR_MESSAGE,
  cleanupSucceeded,
  deviceDraftCleanupPresentation,
  getSharedOfflineDraftLifecycle,
  ticketSucceeded,
  type OfflineDraftLifecycleTicket,
} from "./offline-lifecycle";
import { scheduleAfter } from "./platform/scheduler.js";
import { useKeyedSubscription } from "./platform/use-keyed-subscription.js";
import { webStorage } from "./platform/web-storage.js";
import { apiFetch } from "./platform/api-fetch.js";

const ANSWERS_SIGNED_IN = {
  authenticated: true,
  consent_required: true,
  deletion_pending: true,
  restoring: false,
  signed_out: false,
  maintenance: false,
  update_required: false,
  cleanup_failed: false,
  error: false,
} as const satisfies Record<SessionState["kind"], boolean>;

const REFUSES_RECHECK = {
  authenticated: true,
  consent_required: true,
  deletion_pending: true,
  restoring: true,
  signed_out: true,
  maintenance: false,
  update_required: false,
  cleanup_failed: false,
  error: false,
} as const satisfies Record<SessionState["kind"], boolean>;

function sessionAtMount() {
  const recalled = sharedSessionMemory.recall();
  if (recalled === null) return { state: { kind: "restoring" } satisfies SessionState, userId: null, activityTracker: null };
  const userId = recalled.session.user.id;
  return { state: recalled, userId, activityTracker: getSharedSessionActivityTracker(userId, scheduleAfter) };
}

export function useSession() {
  const [atMount] = useState(sessionAtMount);
  const [state, setShownState] = useState<SessionState>(atMount.state);
  const shownKindRef = useRef<SessionState["kind"]>(atMount.state.kind);
  const departureMessageRef = useRef<string | null>(null);
  const setState = useCallback((next: SessionState) => {
    sharedSessionMemory.remember(next);
    shownKindRef.current = next.kind;
    setShownState(next);
  }, []);
  const attemptGuardRef = useRef(createSessionAttemptGuard());
  const activityGuardRef = useRef(createSessionAttemptGuard());
  const activityTrackerRef = useRef<ReturnType<typeof getSharedSessionActivityTracker> | null>(atMount.activityTracker);
  const controllerRef = useRef<AbortController | null>(null);
  const lifecycleRef = useRef(getSharedOfflineDraftLifecycle());
  const currentUserIdRef = useRef<string | null>(atMount.userId);
  const lastActivationRef = useRef<Promise<unknown>>(Promise.resolve());

  const activateUser = useCallback((userId: string, ticket: OfflineDraftLifecycleTicket) => {
    const activation = lifecycleRef.current.activate(userId, ticket).then((result) => {
      if (cleanupSucceeded(result)) currentUserIdRef.current = userId;
      return result;
    });
    lastActivationRef.current = activation;
    return activation;
  }, []);

  const showSignedOut = useCallback(() => {
    currentUserIdRef.current = null;
    activityTrackerRef.current = null;
    resetSharedSession();
    const message = departureMessageRef.current;
    setState(message === null ? { kind: "signed_out" } : { kind: "signed_out", message });
  }, [setState]);

  const presentCleanup = useCallback((
    result: { readonly ok: boolean; readonly code?: string },
  ): boolean => {
    const presentation = deviceDraftCleanupPresentation(result);
    if (presentation === "continue") return false;
    if (presentation === "sign_in") {
      showSignedOut();
      return true;
    }
    setState({ kind: "cleanup_failed", message: OFFLINE_CLEANUP_ERROR_MESSAGE });
    return true;
  }, [setState, showSignedOut]);

  const applySignedOut = useCallback(async (
    attempt: number,
    ticketInput?: OfflineDraftLifecycleTicket,
  ): Promise<boolean> => {
    let ticket = ticketInput;
    if (ticket === undefined) {
      const captured = await lifecycleRef.current.captureTicket();
      if (!attemptGuardRef.current.isCurrent(attempt)) return false;
      if (presentCleanup(captured) || !ticketSucceeded(captured)) return false;
      ticket = captured.ticket;
    }
    await lastActivationRef.current;
    const cleanup = await lifecycleRef.current.clearForLogout(
      currentUserIdRef.current ?? undefined,
      ticket,
    );
    if (!attemptGuardRef.current.isCurrent(attempt)) return false;
    if (presentCleanup(cleanup) || !cleanupSucceeded(cleanup)) return false;
    showSignedOut();
    return true;
  }, [presentCleanup, showSignedOut]);

  const restore = useCallback(() => {
    const attempt = attemptGuardRef.current.begin();
    activityGuardRef.current.invalidate();
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    void (async () => {
      const captured = await lifecycleRef.current.captureTicket();
      if (!attemptGuardRef.current.isCurrent(attempt) || controller.signal.aborted) return;
      if (presentCleanup(captured) || !ticketSucceeded(captured)) return;
      const nextState = await restoreSession(apiFetch, controller.signal);
      if (!attemptGuardRef.current.isCurrent(attempt) || controller.signal.aborted) return;
      if (ANSWERS_SIGNED_IN[nextState.kind]) departureMessageRef.current = null;
      if (nextState.kind === "authenticated") {
        const activation = await activateUser(nextState.session.user.id, captured.ticket);
        if (!attemptGuardRef.current.isCurrent(attempt) || controller.signal.aborted) return;
        if (presentCleanup(activation) || !cleanupSucceeded(activation)) return;
        activityTrackerRef.current = getSharedSessionActivityTracker(
          nextState.session.user.id,
          scheduleAfter,
        );
        setState(nextState);
        return;
      }
      if (nextState.kind === "signed_out") {
        await applySignedOut(attempt, captured.ticket);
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
          message: SESSION_ERROR_MESSAGE,
        });
      }
    });
  }, [activateUser, applySignedOut, presentCleanup, setState]);

  const refresh = useCallback(() => {
    if (departureMessageRef.current !== null && REFUSES_RECHECK[shownKindRef.current]) {
      if (shownKindRef.current === "authenticated") setState({ kind: "restoring" });
      return;
    }
    setState({ kind: "restoring" });
    restore();
  }, [restore, setState]);

  const markSignedOut = useCallback((
    message: string,
    ticket?: OfflineDraftLifecycleTicket,
  ) => {
    departureMessageRef.current = message;
    const attempt = attemptGuardRef.current.begin();
    activityGuardRef.current.invalidate();
    controllerRef.current?.abort();
    activityTrackerRef.current = null;
    resetSharedSession();
    return applySignedOut(attempt, ticket);
  }, [applySignedOut]);

  const markSessionExpired = useCallback((ticket?: OfflineDraftLifecycleTicket) => {
    if (departureMessageRef.current === null) void markSignedOut(SESSION_EXPIRED_MESSAGE, ticket);
  }, [markSignedOut]);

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
        presentCleanup(captured);
      }
      return "failed";
    }
    const result = await tracker.record(apiFetch, trackerGeneration);
    if (shouldApplySessionActivityResult(
      result,
      activityGuardRef.current.isCurrent(attempt),
      activityTrackerRef.current === tracker,
      tracker.isGenerationCurrent(trackerGeneration),
    )) {
      markSessionExpired(captured.ticket);
    }
    return result;
  }, [markSessionExpired, presentCleanup]);

  useKeyedSubscription("session", (signal) => {
    signal.addEventListener("abort", () => {
      attemptGuardRef.current.invalidate();
      activityGuardRef.current.invalidate();
      controllerRef.current?.abort();
    }, { once: true });
    restore();
  });

  return { state, refresh, markSignedOut, markSessionExpired, recordActivity };
}

const sharedThemeStore = createThemeStore(() => webStorage("local"));

function themeBeforeHydration(): ThemePreference {
  return "system";
}

export function useThemePreference() {
  const theme = useSyncExternalStore(sharedThemeStore.subscribe, sharedThemeStore.get, themeBeforeHydration);
  return { theme, setTheme: sharedThemeStore.set };
}
