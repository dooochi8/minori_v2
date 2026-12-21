import "../usage/styles.css";

import { useState } from "react";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { useLatest } from "../platform/use-latest.js";

import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { useGardens } from "../garden-hooks";
import { GardenSelector } from "../garden-selector";
import { loadUsageWithMemberNames, type UsageLoadResult } from "../usage/model";
import { UsageRecord, UsageUnavailable } from "../usage/record";
import { MANAGER_ROLES_LABEL } from "../role-labels";
import { BackLink } from "../back-link";

export function meta() {
  return [
    { title: "利用状況 | minori" },
    { name: "description", content: "園の当月の利用枠と原価の記録" },
  ];
}

function UsagePanel({ organizationId, userId, onSessionRecheck }: {
  organizationId: string;
  userId: string;
  onSessionRecheck: () => void;
}) {
  const [state, setState] = useState<UsageLoadResult | { kind: "loading" }>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const unauthorized = useLatest(onSessionRecheck);
  useKeyedSubscription(JSON.stringify([organizationId, userId, attempt]), (signal) => {
    void loadUsageWithMemberNames(organizationId, userId, signal).then((result) => {
      if (signal.aborted) return;
      if (result.kind === "unauthorized" || result.kind === "consent_required" || result.kind === "identity_mismatch") unauthorized.current();
      setState(result);
    }).catch(() => {
      if (!signal.aborted) setState({ kind: "unavailable" });
    });
  });

  const refresh = () => {
    setState({ kind: "loading" });
    setAttempt((value) => value + 1);
  };
  if (state.kind === "loading") return <p role="status" className="usage-message">利用状況を読み込んでいます…</p>;
  if (state.kind !== "ready") {
    const reason = state.kind === "forbidden" || state.kind === "consent_required" ? state.kind : "unavailable";
    return <UsageUnavailable reason={reason} onRetry={refresh} />;
  }
  return <UsageRecord usage={state.usage} userId={userId} memberNames={state.memberNames} onRefresh={refresh} />;
}

export default function Usage() {
  const session = useSession();
  const userId = session.state.kind === "authenticated" ? session.state.session.user.id : "";
  const gardens = useGardens({
    enabled: session.state.kind === "authenticated", identityKey: userId, onUnauthorized: session.refresh,
  });
  if (session.state.kind !== "authenticated") return <SessionEntry state={session.state} refresh={session.refresh} />;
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
          <p>{MANAGER_ROLES_LABEL}向けに、当月の利用枠と原価の記録を表示します。</p>
        </header>
        <GardenSelector state={gardens.state} onSelect={gardens.choose} onRetry={gardens.refresh} />
        {selected ? selected.role === "member" ? (
          <p className="usage-message">この園の利用状況は{MANAGER_ROLES_LABEL}のみ確認できます。別の園を選ぶか、{MANAGER_ROLES_LABEL}にご確認ください。</p>
        ) : (
          <UsagePanel key={JSON.stringify([userId, selected.id, selected.role])}
            organizationId={selected.id} userId={userId} onSessionRecheck={session.refresh} />
        ) : null}
      </div>
    </AppFrame>
  );
}
