import { useCallback, useRef, useState } from "react";

import { TERMS_CONSENT_REQUIRED_MESSAGE } from "../consent/required-copy.js";
import { useKeyedLayoutSubscription, useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { useLatest } from "../platform/use-latest.js";

import {
  acceptInvitation,
  type InvitationMutationResult,
  type InvitationRequest,
} from "./accept";
import { acceptanceViewForConflict } from "./acceptance-view";
import {
  changeMembershipRole,
  createInvitation,
  createOperationId,
  exitMembership,
  fetchManagement,
  resendInvitation,
  revokeInvitation,
  type InvitationRole,
  type ManagementFetchResult,
  type ManagementInvitation,
  type ManagementMember,
  type ManagementRequest,
  type ManagementRole,
  type MutationResult,
} from "./model";
import { apiFetch } from "../platform/api-fetch.js";

export type ManagementState =
  | Readonly<{ kind: "unconnected" }>
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "empty"; userId: string; organizationId: string }>
  | Readonly<{ kind: "forbidden" }>
  | Readonly<{ kind: "failed"; message: string }>
  | Readonly<{
      kind: "ready";
      userId: string;
      organizationId: string;
      members: readonly ManagementMember[];
      invitations: readonly ManagementInvitation[];
    }>;

const MANAGEMENT_UNAVAILABLE_MESSAGE =
  "園の管理情報を現在利用できません。時間をおいて再度お試しください。";

function toState(result: ManagementFetchResult): ManagementState {
  switch (result.kind) {
    case "ready":
      return result.members.length === 0 && result.invitations.length === 0
        ? { kind: "empty", userId: result.userId, organizationId: result.organizationId }
        : result;
    case "forbidden":
      return { kind: "forbidden" };
    case "unavailable":
      return { kind: "failed", message: MANAGEMENT_UNAVAILABLE_MESSAGE };
    case "unauthorized":
    case "identity_mismatch":
      return { kind: "failed", message: "ログインの有効期限が切れました。ログインし直してください。" };
    case "consent_required":
      return { kind: "failed", message: TERMS_CONSENT_REQUIRED_MESSAGE };
    case "failed":
      return { kind: "failed", message: result.message };
  }
}

const RECHECKS_SESSION = {
  ready: false,
  unauthorized: true,
  consent_required: true,
  identity_mismatch: true,
  forbidden: false,
  unavailable: false,
  failed: false,
} as const satisfies Record<ManagementFetchResult["kind"], boolean>;

export interface UseManagementOptions {
  readonly enabled?: boolean;
  readonly identityKey: string;
  readonly userId: string;
  readonly organizationId: string;
  readonly onSessionRecheck?: () => void;
  readonly request?: ManagementRequest;
}

export function useManagement(options: UseManagementOptions) {
  const enabled = options.enabled !== false;
  const request = options.request ?? apiFetch;
  const [state, setState] = useState<ManagementState>({ kind: "unconnected" });
  const [pendingKeys, setPendingKeys] = useState<readonly string[]>([]);
  const onSessionRecheck = useLatest(options.onSessionRecheck);
  const guardRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const operationEpochRef = useRef(0);
  const operationIdsRef = useRef(new Map<string, string>());
  const pendingRef = useRef(new Map<string, Promise<MutationResult>>());
  const pendingTokensRef = useRef(new Map<string, symbol>());

  const publish = useCallback((next: ManagementState) => {
    setState(next);
  }, []);

  const load = useCallback((presentation: "show_loading" | "keep_current") => {
    if (!enabled || options.userId.length === 0 || options.organizationId.length === 0) {
      guardRef.current += 1;
      controllerRef.current?.abort();
      publish({ kind: "unconnected" });
      return;
    }
    const attempt = guardRef.current + 1;
    guardRef.current = attempt;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    if (presentation === "show_loading") publish({ kind: "loading" });
    void fetchManagement(
      request,
      options.userId,
      options.organizationId,
      controller.signal,
    ).then((result) => {
      if (guardRef.current !== attempt || controller.signal.aborted) return;
      if (RECHECKS_SESSION[result.kind]) {
        onSessionRecheck.current?.();
      }
      publish(toState(result));
    }).catch((error: unknown) => {
      if (
        guardRef.current === attempt &&
        !controller.signal.aborted &&
        !(error instanceof DOMException && error.name === "AbortError")
      ) {
        publish({ kind: "failed", message: MANAGEMENT_UNAVAILABLE_MESSAGE });
      }
    });
  }, [enabled, options.organizationId, onSessionRecheck, options.userId, publish, request]);
  const refresh = useCallback(() => { load("show_loading"); }, [load]);

  useKeyedSubscription(JSON.stringify([enabled, options.identityKey, options.userId, options.organizationId]), (signal) => {
    operationEpochRef.current += 1;
    operationIdsRef.current.clear();
    pendingRef.current.clear();
    pendingTokensRef.current.clear();
    setPendingKeys([]);
    refresh();
    signal.addEventListener("abort", () => {
      operationEpochRef.current += 1;
      guardRef.current += 1;
      controllerRef.current?.abort();
      pendingRef.current.clear();
      pendingTokensRef.current.clear();
    }, { once: true });
  });

  const runMutation = useCallback((
    key: string,
    action: (operationId: string) => Promise<MutationResult>,
  ): Promise<MutationResult> => {
    const existing = pendingRef.current.get(key);
    if (existing !== undefined) return existing;
    const epoch = operationEpochRef.current;
    const operationId = operationIdsRef.current.get(key) ?? createOperationId();
    const pendingToken = Symbol(key);
    operationIdsRef.current.set(key, operationId);
    pendingTokensRef.current.set(key, pendingToken);
    setPendingKeys((current) => current.includes(key) ? current : [...current, key]);
    const promise = (async () => {
      const result = await action(operationId);
      if (epoch !== operationEpochRef.current) return { kind: "stale" } as const;
      switch (result.kind) {
        case "ok":
        case "forbidden":
          operationIdsRef.current.delete(key);
          load("keep_current");
          break;
        case "conflict":
          if (result.state === "already_invited") load("keep_current");
          break;
        case "unauthorized":
        case "consent_required":
          onSessionRecheck.current?.();
          break;
        case "rate_limited":
        case "unavailable":
        case "delivery_unavailable":
        case "failed":
        case "stale":
          break;
      }
      return result;
    })().finally(() => {
      if (
        epoch === operationEpochRef.current &&
        pendingTokensRef.current.get(key) === pendingToken
      ) {
        pendingRef.current.delete(key);
        pendingTokensRef.current.delete(key);
        setPendingKeys((current) => current.filter((item) => item !== key));
      }
    });
    pendingRef.current.set(key, promise);
    return promise;
  }, [onSessionRecheck, load]);

  const create = useCallback((email: string, role: InvitationRole) => {
    const normalized = email.trim().toLowerCase();
    return runMutation(
      `create:${normalized}:${role}`,
      (operationId) => createInvitation(request, options.organizationId, normalized, role, operationId),
    );
  }, [options.organizationId, request, runMutation]);

  const resend = useCallback((invitationId: string) => runMutation(
    `resend:${invitationId}`,
    (operationId) => resendInvitation(request, invitationId, operationId),
  ), [request, runMutation]);

  const revoke = useCallback((invitationId: string) => runMutation(
    `revoke:${invitationId}`,
    (operationId) => revokeInvitation(request, invitationId, operationId),
  ), [request, runMutation]);

  const changeRole = useCallback((membershipId: string, role: ManagementRole) => runMutation(
    `role:${membershipId}:${role}`,
    (operationId) => changeMembershipRole(request, options.organizationId, membershipId, role, operationId),
  ), [options.organizationId, request, runMutation]);

  const exit = useCallback((membershipId: string) => runMutation(
    `exit:${membershipId}`,
    (operationId) => exitMembership(request, options.organizationId, membershipId, operationId),
  ), [options.organizationId, request, runMutation]);

  return {
    state,
    refresh,
    pendingKeys,
    create,
    resend,
    revoke,
    changeRole,
    exit,
    isPending: (key: string) => pendingKeys.includes(key),
  };
}

export type InvitationAcceptanceState =
  | Readonly<{ kind: "idle" }>
  | Readonly<{ kind: "submitting" }>
  | Readonly<{ kind: "accepted"; organizationId: string | null; replayed: boolean }>
  | Readonly<{ kind: "unauthorized" }>
  | Readonly<{ kind: "consent_required" | "forbidden" | "expired" | "wrong_email" | "invalid_or_wrong_account" | "already_member" | "revoked" | "failed"; message: string }>;

export interface InvitationAcceptanceOptions {
  readonly onSessionRecheck?: () => void;
  readonly onMembershipConfirmed?: () => void;
  readonly request?: InvitationRequest;
}

export function useInvitationAcceptance(
  invitationId: string,
  token: string,
  identityKey: string,
  { onSessionRecheck, onMembershipConfirmed, request = apiFetch }: InvitationAcceptanceOptions = {},
) {
  const [state, setState] = useState<InvitationAcceptanceState>({ kind: "idle" });
  const linkKey = JSON.stringify([identityKey, invitationId, token]);
  const [trackedLinkKey, setTrackedLinkKey] = useState(linkKey);
  if (trackedLinkKey !== linkKey) {
    setTrackedLinkKey(linkKey);
    setState({ kind: "idle" });
  }
  const sessionRecheck = useLatest(onSessionRecheck);
  const membershipConfirmed = useLatest(onMembershipConfirmed);
  const operationIdRef = useRef(createOperationId());
  const inFlightRef = useRef<Promise<InvitationMutationResult> | null>(null);
  const attemptRef = useRef(0);

  useKeyedLayoutSubscription(linkKey, (signal) => {
    attemptRef.current += 1;
    operationIdRef.current = createOperationId();
    inFlightRef.current = null;
    signal.addEventListener("abort", function ignoreResponsesForReplacedLink() {
      attemptRef.current += 1;
      inFlightRef.current = null;
    }, { once: true });
  });

  const accept = useCallback(() => {
    if (inFlightRef.current !== null) return inFlightRef.current;
    const attempt = attemptRef.current;
    setState({ kind: "submitting" });
    const promise = acceptInvitation(request, invitationId, token, operationIdRef.current);
    inFlightRef.current = promise;
    void promise.then((result) => {
      if (attemptRef.current !== attempt) return;
      if (result.kind === "ok") {
        setState({ kind: "accepted", organizationId: result.organizationId, replayed: result.replayed === true });
        membershipConfirmed.current?.();
      } else if (result.kind === "unauthorized") {
        setState({ kind: "unauthorized" });
        sessionRecheck.current?.();
      } else if (result.kind === "consent_required") {
        setState({ kind: "consent_required", message: TERMS_CONSENT_REQUIRED_MESSAGE });
        sessionRecheck.current?.();
      } else if (result.kind === "conflict") {
        setState(acceptanceViewForConflict(result.state));
        if (result.state === "already_member") membershipConfirmed.current?.();
      } else if (result.kind === "forbidden") {
        setState({ kind: "forbidden", message: "この招待を受け取る権限がありません。" });
      } else {
        setState({ kind: "failed", message: "招待を受け付けられませんでした。接続を確認して再度お試しください。" });
      }
    }).finally(() => {
      if (attemptRef.current === attempt) inFlightRef.current = null;
    });
    return promise;
  }, [invitationId, membershipConfirmed, request, sessionRecheck, token]);

  return { state, accept };
}
