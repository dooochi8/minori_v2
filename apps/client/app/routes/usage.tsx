import "../usage/styles.css";

import { useState } from "react";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { useLatest } from "../platform/use-latest.js";
import { Link } from "react-router";

import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { useGardens } from "../garden-hooks";
import { shellGardenStatus } from "../garden-model";
import { GardenSelector } from "../garden-selector";
import { fetchOrganizationUsage, type UsageFetchResult } from "../usage/model";
import { UsageRecord } from "../usage/record";

export function meta() {
  return [
    { title: "利用状況 | minori" },
    { name: "description", content: "園の当月の利用枠と原価の記録" },
  ];
}

function UsagePanel({ organizationId, userId, onUnauthorized }: {
  organizationId: string;
  userId: string;
  onUnauthorized: () => void;
}) {
  const [state, setState] = useState<UsageFetchResult | { kind: "loading" }>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const unauthorized = useLatest(onUnauthorized);
  useKeyedSubscription(JSON.stringify([organizationId, userId, attempt]), (signal) => {
    void fetchOrganizationUsage(organizationId, userId, signal).then((result) => {
      if (signal.aborted) return;
      if (result.kind === "unauthorized" || result.kind === "identity_mismatch") unauthorized.current();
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
  if (state.kind !== "ready") return (
    <section className="usage-message" aria-labelledby="usage-error-title">
      <h2 id="usage-error-title" role="alert">{state.kind === "forbidden" ? "この園の利用状況を表示する権限がありません" : "利用状況を取得できません"}</h2>
      <p>{state.kind === "forbidden" ? "ownerまたはadminの権限が必要です。園の選択と所属状態を確認してください。" : "時間をおいて、もう一度取得してください。"}</p>
      <button type="button" className="secondary-button" onClick={refresh}>もう一度取得する</button>
    </section>
  );
  return <UsageRecord usage={state.usage} userId={userId} onRefresh={refresh} />;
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
      gardenStatus={shellGardenStatus(gardens.state)}
      onUserAction={session.recordActivity}>
      <div className="usage-page">
        <header className="settings-heading">
          <Link to="/settings" className="usage-back">設定に戻る</Link>
          <p className="eyebrow">USAGE</p><h1>利用状況</h1>
          <p>園のowner・admin向けに、当月の利用枠と原価の記録を表示します。</p>
        </header>
        <GardenSelector state={gardens.state} onSelect={gardens.choose} onRetry={gardens.refresh} />
        {selected ? selected.role === "member" ? (
          <p className="usage-message">この園の利用状況はowner・adminのみ確認できます。別の園を選ぶか、園の管理者にご確認ください。</p>
        ) : (
          <UsagePanel key={JSON.stringify([userId, selected.id, selected.role])}
            organizationId={selected.id} userId={userId} onUnauthorized={session.refresh} />
        ) : null}
      </div>
    </AppFrame>
  );
}
