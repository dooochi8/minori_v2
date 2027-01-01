import "../usage/styles.css";

import { useState } from "react";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { useLatest } from "../platform/use-latest.js";

import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { useGardens } from "../garden-hooks";
import { GardenSelector } from "../garden-selector";
import { loadUsageWithMemberNames, type UsageLoadResult } from "../usage/model";
import { UsageRecord, UsageUnavailable, type UsageRefresh, type UsageUnavailableReason } from "../usage/record";
import { MANAGER_ROLES_LABEL } from "../role-labels";
import { BackLink } from "../back-link";

export function meta() {
  return [
    { title: "利用状況 | minori" },
    { name: "description", content: "園の当月の利用枠と原価の記録" },
  ];
}

type UsagePanelState =
  | Exclude<UsageLoadResult, { kind: "ready" }>
  | (Extract<UsageLoadResult, { kind: "ready" }> & { readonly refresh: UsageRefresh })
  | Readonly<{ kind: "loading" }>;

const RECHECKS_SESSION = {
  ready: false,
  unauthorized: true,
  consent_required: true,
  identity_mismatch: true,
  forbidden: false,
  unavailable: false,
  invalid: false,
} as const satisfies Record<UsageLoadResult["kind"], boolean>;

const UNAVAILABLE_REASONS = {
  forbidden: "forbidden",
  consent_required: "consent_required",
  unauthorized: "unavailable",
  identity_mismatch: "unavailable",
  unavailable: "unavailable",
  invalid: "unavailable",
} as const satisfies Record<Exclude<UsageLoadResult["kind"], "ready">, UsageUnavailableReason>;

function afterLoad(shown: UsagePanelState, result: UsageLoadResult): UsagePanelState {
  if (result.kind === "ready") return { ...result, refresh: "idle" };
  return result.kind === "unavailable" && shown.kind === "ready" ? { ...shown, refresh: "failed" } : result;
}

function UsagePanel({ organizationId, userId, canChangeCostLines, onSessionRecheck }: {
  organizationId: string;
  userId: string;
  canChangeCostLines: boolean;
  onSessionRecheck: () => void;
}) {
  const [state, setState] = useState<UsagePanelState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const unauthorized = useLatest(onSessionRecheck);
  useKeyedSubscription(JSON.stringify([organizationId, userId, attempt]), (signal) => {
    void loadUsageWithMemberNames(organizationId, userId, signal).then((result) => {
      if (signal.aborted) return;
      if (RECHECKS_SESSION[result.kind]) unauthorized.current();
      setState((shown) => afterLoad(shown, result));
    }).catch(() => {
      if (!signal.aborted) setState((shown) => afterLoad(shown, { kind: "unavailable" }));
    });
  });

  const refresh = () => {
    setState((shown) => shown.kind === "ready" ? { ...shown, refresh: "loading" } : { kind: "loading" });
    setAttempt((value) => value + 1);
  };
  if (state.kind === "loading") return <p role="status" className="usage-message">利用状況を読み込んでいます…</p>;
  if (state.kind !== "ready") return <UsageUnavailable reason={UNAVAILABLE_REASONS[state.kind]} onRetry={refresh} />;
  return <UsageRecord usage={state.usage} userId={userId} memberNames={state.memberNames} canChangeCostLines={canChangeCostLines}
    refresh={state.refresh} onRefresh={refresh} onSessionRecheck={onSessionRecheck} />;
}

export default function Usage() {
  const session = useSession();
  const userId = session.state.kind === "authenticated" ? session.state.session.user.id : "";
  const gardens = useGardens({
    enabled: session.state.kind === "authenticated", identityKey: userId, onUnauthorized: session.refresh,
  });
  if (session.state.kind !== "authenticated") return <SessionEntry {...session} />;
  const gardenState = gardens.state;
  const selected = gardenState.kind === "ready"
    ? gardenState.gardens.find((garden) => garden.id === gardenState.selectedGardenId)
    : undefined;
  return (
    <AppFrame active="settings" user={session.state.session.user}
      gardenState={gardens.state}
      onUserAction={session.recordActivity}>
      <div className="usage-page">
        <header className="settings-heading">
          <BackLink destination="設定" />
          <h1>利用状況</h1>
          <p>{MANAGER_ROLES_LABEL}向けに、今月の利用額と、利用枠・原価の記録を表示します。</p>
        </header>
        <GardenSelector state={gardens.state} onSelect={gardens.choose} onRetry={gardens.refresh} />
        {selected ? selected.role === "member" ? (
          <p className="usage-message">この園の利用状況は{MANAGER_ROLES_LABEL}のみ確認できます。別の園を選ぶか、{MANAGER_ROLES_LABEL}にご確認ください。</p>
        ) : (
          <UsagePanel key={JSON.stringify([userId, selected.id, selected.role])}
            organizationId={selected.id} userId={userId} canChangeCostLines={selected.role === "owner"} onSessionRecheck={session.refresh} />
        ) : null}
      </div>
    </AppFrame>
  );
}
