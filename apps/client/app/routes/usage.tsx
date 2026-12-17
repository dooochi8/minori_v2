import "../usage/styles.css";

import type { OrganizationUsage } from "@minori/contracts";
import { useState } from "react";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { useLatest } from "../platform/use-latest.js";

import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { useGardens } from "../garden-hooks";
import { GardenSelector } from "../garden-selector";
import { fetchManagementMembers, type ManagementMembersFetchResult } from "../invitations/model";
import { fetchOrganizationUsage, type UsageFetchResult } from "../usage/model";
import { UsageRecord, UsageUnavailable } from "../usage/record";
import { MANAGER_ROLES_LABEL } from "../role-labels";
import { BackLink } from "../back-link";

export function meta() {
  return [
    { title: "利用状況 | minori" },
    { name: "description", content: "園の当月の利用枠と原価の記録" },
  ];
}

type UsagePanelState =
  | Readonly<{ kind: "loading" }>
  | Exclude<UsageFetchResult, { kind: "ready" }>
  | Readonly<{ kind: "ready"; usage: OrganizationUsage; memberNames: ReadonlyMap<string, string> }>;

const memberNamesOf = (members: ManagementMembersFetchResult): ReadonlyMap<string, string> =>
  new Map(members.kind === "ready" ? members.members.map((member) => [member.userId, member.name]) : []);

function UsagePanel({ organizationId, userId, onUnauthorized }: {
  organizationId: string;
  userId: string;
  onUnauthorized: () => void;
}) {
  const [state, setState] = useState<UsagePanelState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const unauthorized = useLatest(onUnauthorized);
  useKeyedSubscription(JSON.stringify([organizationId, userId, attempt]), (signal) => {
    void Promise.all([
      fetchOrganizationUsage(organizationId, userId, signal),
      fetchManagementMembers(fetch, userId, organizationId, signal),
    ]).then(([result, members]) => {
      if (signal.aborted) return;
      if (result.kind === "unauthorized" || result.kind === "identity_mismatch") unauthorized.current();
      setState(result.kind === "ready" ? { ...result, memberNames: memberNamesOf(members) } : result);
    }).catch(() => {
      if (!signal.aborted) setState({ kind: "unavailable" });
    });
  });

  const refresh = () => {
    setState({ kind: "loading" });
    setAttempt((value) => value + 1);
  };
  if (state.kind === "loading") return <p role="status" className="usage-message">利用状況を読み込んでいます…</p>;
  if (state.kind !== "ready") return <UsageUnavailable forbidden={state.kind === "forbidden"} onRetry={refresh} />;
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
            organizationId={selected.id} userId={userId} onUnauthorized={session.refresh} />
        ) : null}
      </div>
    </AppFrame>
  );
}
