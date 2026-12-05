import "../usage/styles.css";

import { useState } from "react";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { useLatest } from "../platform/use-latest.js";
import { Link } from "react-router";
import { USAGE_PROVIDER_COST_UNIT, type UsageBalance } from "@minori/contracts";

import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { useGardens } from "../garden-hooks";
import { shellGardenStatus } from "../garden-model";
import { GardenSelector } from "../garden-selector";
import { fetchOrganizationUsage, formatUsageYen, type UsageFetchResult } from "../usage/model";

export function meta() {
  return [
    { title: "利用状況 | minori" },
    { name: "description", content: "園の当月の利用枠と原価の記録" },
  ];
}

const featureNames: Record<string, string> = {
  mail: "メール作成", seisaku: "制作案", nurie: "ぬりえ", illust: "イラスト", youroku: "要録",
};

function BalanceCard({ balance, userId }: { balance: UsageBalance; userId: string }) {
  const cost = balance.unit === USAGE_PROVIDER_COST_UNIT;
  const format = (value: number) => cost ? formatUsageYen(value) : value.toLocaleString("ja-JP");
  return (
    <li className="usage-card">
      <h3>{Object.hasOwn(featureNames, balance.feature_id) ? featureNames[balance.feature_id] : balance.feature_id}</h3>
      <p className="usage-scope">{balance.user_id === null ? "園共通" : balance.user_id === userId ? "あなた" : `ユーザーID: ${balance.user_id}`}</p>
      {!cost ? <p className="usage-note">単位: {balance.unit}</p> : null}
      <dl className="usage-amounts">
        <div><dt>{cost ? "上限" : "利用枠"}</dt><dd>{format(balance.limit_amount)}</dd></div>
        <div><dt>{cost ? "確定した原価" : "使用済み"}</dt><dd>{format(balance.consumed_amount)}</dd></div>
        <div><dt>処理中</dt><dd>{format(balance.held_amount)}</dd></div>
        <div><dt>{cost ? "使える残り" : "残り"}</dt><dd>{format(balance.remaining_amount)}</dd></div>
      </dl>
      {balance.consumed_amount + balance.held_amount > balance.limit_amount ? (
        <p className="usage-note">使用済みと処理中の合計が上限を超えています。超えた分も記録に残っています。</p>
      ) : null}
    </li>
  );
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
  const usage = state.usage;
  const credits = usage.balances.filter((balance) => balance.unit !== USAGE_PROVIDER_COST_UNIT);
  const costs = usage.balances.filter((balance) => balance.unit === USAGE_PROVIDER_COST_UNIT);
  const timestamp = new Intl.DateTimeFormat("ja-JP", {
    year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tokyo",
  }).format(new Date(usage.as_of));
  return (
    <div>
      <div className="usage-toolbar">
        <div><h2>{usage.period} の記録</h2><p className="usage-note">日本時間・取得基準 {timestamp}（JST）</p></div>
        <button type="button" className="secondary-button" onClick={refresh}>最新の記録を取得</button>
      </div>
      {usage.data_state === "not_recorded" ? (
        <section className="usage-message" aria-labelledby="usage-empty-title">
          <h3 id="usage-empty-title">今月はまだ AI App が使われていません</h3>
          <p>AI App を使うと、その月の利用枠と原価がここに表示されます。</p>
          <Link className="secondary-button usage-empty-action" to="/">AI App を選ぶ</Link>
        </section>
      ) : (
        <>
          <section aria-labelledby="usage-credit-title">
            <h2 id="usage-credit-title">利用者クレジット</h2>
            <p className="usage-note">残りは、利用枠から使用済みと処理中の分を引いた量です。</p>
            {credits.length === 0 ? <p>クレジットはまだ使われていません。</p> : (
              <ul className="usage-grid">{credits.map((balance) => <BalanceCard key={JSON.stringify([balance.user_id, balance.feature_id, balance.unit])} balance={balance} userId={userId} />)}</ul>
            )}
          </section>
          <section className="usage-costs" aria-labelledby="usage-cost-title">
            <h2 id="usage-cost-title">原価</h2>
            <p className="usage-note">AI の利用にかかった原価の見込みです。利用者への請求額ではありません。結果がまだ確定していない分は「処理中」に入ります。</p>
            <dl className="usage-totals">
              <div><dt>原価の合計（見込み）</dt><dd>{formatUsageYen(usage.estimated_cost_jpy_micros)}</dd></div>
              <div><dt>処理中の分</dt><dd>{formatUsageYen(usage.unsettled_reservation_jpy_micros)}</dd></div>
            </dl>
            <ul className="usage-grid">{costs.map((balance) => <BalanceCard key={JSON.stringify([balance.user_id, balance.feature_id, balance.unit])} balance={balance} userId={userId} />)}</ul>
          </section>
        </>
      )}
      <p className="usage-note">この画面では記録を見るだけです。料金や上限はここでは変えられません。まだ使われていない AI App は表示されません。</p>
    </div>
  );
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
