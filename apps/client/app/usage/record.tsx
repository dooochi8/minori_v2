import { Link } from "react-router";
import { CORE6_FEATURES, USAGE_PROVIDER_COST_UNIT, type ShownOrganizationUsage, type UsageBalance } from "@minori/contracts";

import { formatMonthlyYen, formatUsageYen, labelUsageScopes, remainingGauge, type ScopedUsageBalance } from "./model";
import { CostLinesCard } from "./cost-lines-card";
import { RemainingRing } from "./remaining-ring";
import { newerReleaseStep } from "../newer-release.js";
import { MANAGER_ROLES_LABEL } from "../role-labels";
import { TERMS_CONSENT_REQUIRED_COPY } from "../consent/required-copy.js";

const featureName = (featureId: string) => CORE6_FEATURES.find((feature) => feature.id === featureId)?.name ?? "AI App";

function BalanceCard({ row: { balance, scope } }: { row: ScopedUsageBalance }) {
  const cost = balance.unit === USAGE_PROVIDER_COST_UNIT;
  const format = (value: number) => cost ? formatUsageYen(value) : value.toLocaleString("ja-JP");
  return (
    <li className="usage-card">
      <div className="usage-card__head">
        <div className="usage-card__title">
          <h3>{featureName(balance.feature_id)}</h3>
          <p className="usage-scope">{scope}</p>
        </div>
        <RemainingRing gauge={remainingGauge(balance.remaining_amount, balance.limit_amount)} />
      </div>
      <dl className="usage-amounts">
        <div><dt>{cost ? "上限" : "利用枠"}</dt><dd>{format(balance.limit_amount)}</dd></div>
        <div><dt>{cost ? "使用済み（見込み）" : "使用済み"}</dt><dd>{format(balance.consumed_amount)}</dd></div>
        <div><dt>処理中</dt><dd>{format(balance.held_amount)}</dd></div>
        <div><dt>残り</dt><dd>{format(balance.remaining_amount)}</dd></div>
      </dl>
      {balance.consumed_amount + balance.held_amount > balance.limit_amount ? (
        <p className="usage-note">使用済みと処理中の合計が今の上限を超えています。期限の切れた一時追加枠で使った分を含め、超えた分も記録に残っています。</p>
      ) : null}
    </li>
  );
}

export type UsageRefresh = "idle" | "loading" | "failed";

const balanceKey = (balance: UsageBalance) => JSON.stringify([balance.user_id, balance.feature_id, balance.unit]);

export function UsageRecord({ usage, userId, memberNames, canChangeCostLines, refresh, onRefresh, onSessionRecheck }: {
  usage: ShownOrganizationUsage;
  userId: string;
  memberNames: ReadonlyMap<string, string> | null;
  canChangeCostLines: boolean;
  refresh: UsageRefresh;
  onRefresh: () => void;
  onSessionRecheck: () => void;
}) {
  const { rows, namesMissing } = labelUsageScopes(usage.balances, userId, memberNames);
  const credits = rows.filter((row) => row.balance.unit !== USAGE_PROVIDER_COST_UNIT);
  const costs = rows.filter((row) => row.balance.unit === USAGE_PROVIDER_COST_UNIT);
  const refreshing = refresh === "loading";
  const isUnknownState = usage.data_state === "unknown";
  const timestamp = new Intl.DateTimeFormat("ja-JP", {
    year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tokyo",
  }).format(new Date(usage.as_of));
  const [year, month] = usage.period.split("-").map(Number);
  return (
    <div>
      <div className="usage-toolbar">
        <div><h2>{year}年{month}月の記録</h2><p className="usage-note">{timestamp} 時点（日本時間）</p></div>
        <button type="button" className="secondary-button" aria-disabled={refreshing} onClick={refreshing ? undefined : onRefresh}>{refreshing ? "取得しています…" : "最新の記録を取得"}</button>
      </div>
      {refresh === "failed" ? <p className="form-message form-message--error" role="alert">最新の記録を取得できませんでした。前に取得した記録を表示しています。</p> : null}
      <CostLinesCard usage={usage} canChange={canChangeCostLines} refreshing={refreshing} onReload={onRefresh} onSessionRecheck={onSessionRecheck} />
      {usage.data_state === "not_recorded" ? (
        <section className="usage-message" aria-labelledby="usage-empty-title">
          <h3 id="usage-empty-title">この園では今月まだ AI App が使われていません</h3>
          <p>AI App を使うと、今月の利用枠と原価がここに表示されます。</p>
          <Link className="secondary-button usage-empty-action" to="/">AI App を選ぶ</Link>
        </section>
      ) : isUnknownState && usage.balances.length === 0 ? (
        <section className="usage-message" aria-labelledby="usage-unknown-title">
          <h3 id="usage-unknown-title">この画面では、今月の記録を表示できません</h3>
          <p>{newerReleaseStep()}、表示できることがあります。</p>
        </section>
      ) : (
        <>
          {isUnknownState ? <p className="usage-note">この画面では、今月の記録の一部を表示できないことがあります。{newerReleaseStep()}、表示できることがあります。</p> : null}
          <section aria-labelledby="usage-credit-title">
            <h2 id="usage-credit-title">利用者クレジット</h2>
            <p className="usage-note">残りは、利用枠から使用済みと処理中の分を引いた量です。</p>
            {namesMissing ? <p className="usage-note">職員の名前を取得できなかったため、ほかの職員は番号で表示しています。「最新の記録を取得」でもう一度読み込めます。</p> : null}
            {credits.length === 0 ? <p>{isUnknownState ? "この画面で表示できるクレジットの記録はありません。" : "クレジットの記録はありません。"}</p> : (
              <ul className="usage-grid">{credits.map((row) => <BalanceCard key={balanceKey(row.balance)} row={row} />)}</ul>
            )}
          </section>
          <section className="usage-costs" aria-labelledby="usage-cost-title">
            <h2 id="usage-cost-title">原価</h2>
            <p className="usage-note">AI の利用にかかった原価の見込みです。利用者への請求額ではありません。結果がまだ確定していない分は「処理中」に入ります。原価の合計と処理中の分を足した額が、上の「今月の利用額」です。上限と利用枠は1か月ごとの値で、残りが足りないとその AI App は新しく使えません。</p>
            <dl className="usage-totals">
              <div><dt>原価の合計（見込み）</dt><dd>{formatMonthlyYen(usage, usage.estimated_cost_jpy_micros)}</dd></div>
              <div><dt>処理中の分</dt><dd>{formatMonthlyYen(usage, usage.unsettled_reservation_jpy_micros)}</dd></div>
            </dl>
            <ul className="usage-grid">{costs.map((row) => <BalanceCard key={balanceKey(row.balance)} row={row} />)}</ul>
          </section>
          <p className="usage-note">まだ使われていない AI App は表示されません。</p>
        </>
      )}
      <p className="usage-note">職員ごとの利用枠とAppごとの上限は、この画面では変えられません。</p>
    </div>
  );
}

export type UsageUnavailableReason = "forbidden" | "consent_required" | "unavailable";

const UNAVAILABLE_COPY: Readonly<Record<UsageUnavailableReason, { readonly title: string; readonly hint: string }>> = {
  forbidden: { title: "この園の利用状況を表示する権限がありません", hint: `${MANAGER_ROLES_LABEL}の権限が必要です。園の選択と所属状態を確認してください。` },
  consent_required: TERMS_CONSENT_REQUIRED_COPY,
  unavailable: { title: "利用状況を取得できません", hint: "時間をおいて、もう一度取得してください。" },
};

export function UsageUnavailable({ reason, onRetry }: { reason: UsageUnavailableReason; onRetry: () => void }) {
  const copy = UNAVAILABLE_COPY[reason];
  return (
    <section className="usage-message" aria-labelledby="usage-error-title">
      <h2 id="usage-error-title" role="alert">{copy.title}</h2>
      <p>{copy.hint}</p>
      <button type="button" className="secondary-button" onClick={onRetry}>もう一度取得する</button>
    </section>
  );
}
