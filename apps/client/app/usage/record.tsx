import { Link } from "react-router";
import { USAGE_PROVIDER_COST_UNIT, type OrganizationUsage, type UsageBalance } from "@minori/contracts";

import { formatUsageYen } from "./model";
import { MANAGER_ROLES_LABEL } from "../role-labels";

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
        <div><dt>{cost ? "使用済み（見込み）" : "使用済み"}</dt><dd>{format(balance.consumed_amount)}</dd></div>
        <div><dt>処理中</dt><dd>{format(balance.held_amount)}</dd></div>
        <div><dt>残り</dt><dd>{format(balance.remaining_amount)}</dd></div>
      </dl>
      {balance.consumed_amount + balance.held_amount > balance.limit_amount ? (
        <p className="usage-note">使用済みと処理中の合計が上限を超えています。超えた分も記録に残っています。</p>
      ) : null}
    </li>
  );
}

const balanceKey = (balance: UsageBalance) => JSON.stringify([balance.user_id, balance.feature_id, balance.unit]);

export function UsageRecord({ usage, userId, onRefresh }: {
  usage: OrganizationUsage;
  userId: string;
  onRefresh: () => void;
}) {
  const credits = usage.balances.filter((balance) => balance.unit !== USAGE_PROVIDER_COST_UNIT);
  const costs = usage.balances.filter((balance) => balance.unit === USAGE_PROVIDER_COST_UNIT);
  const timestamp = new Intl.DateTimeFormat("ja-JP", {
    year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tokyo",
  }).format(new Date(usage.as_of));
  const [year, month] = usage.period.split("-").map(Number);
  return (
    <div>
      <div className="usage-toolbar">
        <div><h2>{year}年{month}月の記録</h2><p className="usage-note">{timestamp} 時点（日本時間）</p></div>
        <button type="button" className="secondary-button" onClick={onRefresh}>最新の記録を取得</button>
      </div>
      {usage.data_state === "not_recorded" ? (
        <section className="usage-message" aria-labelledby="usage-empty-title">
          <h3 id="usage-empty-title">この園では今月まだ AI App が使われていません</h3>
          <p>AI App を使うと、今月の利用枠と原価がここに表示されます。</p>
          <Link className="secondary-button usage-empty-action" to="/">AI App を選ぶ</Link>
        </section>
      ) : (
        <>
          <section aria-labelledby="usage-credit-title">
            <h2 id="usage-credit-title">利用者クレジット</h2>
            <p className="usage-note">残りは、利用枠から使用済みと処理中の分を引いた量です。</p>
            {credits.length === 0 ? <p>クレジットの記録はありません。</p> : (
              <ul className="usage-grid">{credits.map((balance) => <BalanceCard key={balanceKey(balance)} balance={balance} userId={userId} />)}</ul>
            )}
          </section>
          <section className="usage-costs" aria-labelledby="usage-cost-title">
            <h2 id="usage-cost-title">原価</h2>
            <p className="usage-note">AI の利用にかかった原価の見込みです。利用者への請求額ではありません。結果がまだ確定していない分は「処理中」に入ります。上限と利用枠は1か月ごとの値で、残りが足りないとその AI App は新しく使えません。</p>
            <dl className="usage-totals">
              <div><dt>原価の合計（見込み）</dt><dd>{formatUsageYen(usage.estimated_cost_jpy_micros)}</dd></div>
              <div><dt>処理中の分</dt><dd>{formatUsageYen(usage.unsettled_reservation_jpy_micros)}</dd></div>
            </dl>
            <ul className="usage-grid">{costs.map((balance) => <BalanceCard key={balanceKey(balance)} balance={balance} userId={userId} />)}</ul>
          </section>
          <p className="usage-note">まだ使われていない AI App は表示されません。</p>
        </>
      )}
      <p className="usage-note">この画面では記録を見るだけです。料金や上限はここでは変えられません。</p>
    </div>
  );
}

export function UsageUnavailable({ forbidden, onRetry }: { forbidden: boolean; onRetry: () => void }) {
  return (
    <section className="usage-message" aria-labelledby="usage-error-title">
      <h2 id="usage-error-title" role="alert">{forbidden ? "この園の利用状況を表示する権限がありません" : "利用状況を取得できません"}</h2>
      <p>{forbidden ? `${MANAGER_ROLES_LABEL}の権限が必要です。園の選択と所属状態を確認してください。` : "時間をおいて、もう一度取得してください。"}</p>
      <button type="button" className="secondary-button" onClick={onRetry}>もう一度取得する</button>
    </section>
  );
}
