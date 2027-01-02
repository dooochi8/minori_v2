import {
  AI_KEY_PROVIDERS,
  type ClientErrorScreen,
  type ClientErrorSource,
  type OpsAiKeyStatuses,
  type OpsAuditLog,
  type OpsClientErrorGroup,
  type OpsErrorGroup,
  type OpsLifecycleStatus,
  type OpsMembershipStatus,
  type ShownOpsOrganization,
  type ShownOpsOrganizationChange,
  type ShownOpsOverview,
  type ShownAiKeyStatus,
  type OpsUser,
} from "@minori/contracts";

import { AI_KEY_PROVIDER_NAMES } from "../ai-keys/copy";
import { AiKeyStatusLabel } from "../ai-keys/status-label";
import { featureLabel } from "../ai-results/labels";
import { ROLE_LABELS } from "../role-labels";
import { formatUsageYen } from "../usage/model";
import { formatJstDateTime } from "../jst-time";
import { SkippedRowsNote } from "../skipped-rows-note";
import { FeatureSuspensionControls } from "./feature-suspensions";
import { QuotaGrantControls } from "./quota-grants";
import { formatOpsPeriod, formatQuotaGrantLastDay } from "./model";

const LIFECYCLE_LABELS: Readonly<Record<OpsLifecycleStatus, string>> = {
  active: "有効",
  suspended: "停止中",
  deleted: "削除済み",
  unrecorded: "記録なし",
};

const MEMBERSHIP_LABELS: Readonly<Record<OpsMembershipStatus, string>> = {
  active: "有効",
  suspended: "停止中",
  unrecorded: "記録なし",
};

const OUTCOME_LABELS: Readonly<Record<OpsErrorGroup["outcome_kind"], string>> = {
  failed: "失敗",
  refused: "拒否",
  empty: "空の出力",
};

const CLIENT_ERROR_SOURCE_LABELS: Readonly<Record<ClientErrorSource, string>> = {
  render: "画面の表示",
  window_error: "画面の処理",
  unhandled_rejection: "裏で動く処理",
};

const CLIENT_ERROR_SCREEN_LABELS: Readonly<Record<ClientErrorScreen, string>> = {
  home: "ホーム",
  login: "ログイン",
  register: "新規登録",
  settings: "設定",
  usage: "利用状況",
  members: "メンバー",
  ops: "運営",
  "garden-application": "園の新設申請",
  invitation: "招待",
  mail: featureLabel("mail"),
  seisaku: featureLabel("seisaku"),
  nurie: featureLabel("nurie"),
  illust: featureLabel("illust"),
  youroku: featureLabel("youroku"),
  geki: featureLabel("geki"),
  kotoba: featureLabel("kotoba"),
  otayori: featureLabel("otayori"),
  denwa: featureLabel("denwa"),
  hiyari: featureLabel("hiyari"),
  asobi: featureLabel("asobi"),
  hattatsu: featureLabel("hattatsu"),
  ehon: featureLabel("ehon"),
  "shared-form": "共通フォーム",
  "image-prep": "画像の準備",
  runs: "実行の履歴",
  run: "実行の詳細",
  shared: "共有",
  "shared-artifact": "共有された成果物",
  "verify-email": "メール確認",
  legal: "規約・ポリシー",
  support: "サポート",
  "not-found": "見つからないページ",
  unknown: "不明",
};

function AiKeyStatusList({ statuses }: { statuses: OpsAiKeyStatuses<ShownAiKeyStatus> }) {
  return (
    <ul className="ops-ai-keys">
      {AI_KEY_PROVIDERS.map((provider) => (
        <li key={provider}><span>{AI_KEY_PROVIDER_NAMES[provider]}</span><AiKeyStatusLabel status={statuses[provider]} /></li>
      ))}
    </ul>
  );
}

function OrganizationsSection({ organizations, skipped, truncated, onOrganizationChanged }: {
  organizations: readonly ShownOpsOrganization[];
  skipped: number;
  truncated: boolean;
  onOrganizationChanged: (change: ShownOpsOrganizationChange) => void;
}) {
  return (
    <section className="ops-section" aria-labelledby="ops-organizations-title">
      <h2 id="ops-organizations-title">園</h2>
      {truncated ? <p className="ops-note" role="status">園が多いため、新しい順に{organizations.length}件だけ表示しています。</p> : null}
      {organizations.length === 0 ? (skipped > 0 ? null : <p>園はまだありません。</p>) : (
        <>
          <p className="ops-note">APIキーの「使えます」は、直近の生成が支払いなどの理由で断られていても表示します。登録や確かめ直しは、{ROLE_LABELS.owner}が設定の画面で行います。</p>
          <div className="ops-table-scroll">
            <table className="ops-table">
              <thead>
                <tr><th scope="col">園</th><th scope="col">状態</th><th scope="col">有効なメンバー</th><th scope="col">当月の推定原価</th><th scope="col">処理中の分</th><th scope="col">APIキー</th><th scope="col">AI App の停止</th><th scope="col">一時追加枠</th></tr>
              </thead>
              <tbody>
                {organizations.map((organization) => (
                  <tr key={organization.id}>
                    <th scope="row" className="ops-garden">{organization.name}<span className="ops-id">{organization.id}</span></th>
                    <td className="ops-status">{LIFECYCLE_LABELS[organization.status]}</td>
                    <td className="ops-number">{organization.active_member_count.toLocaleString("ja-JP")}人</td>
                    <td className="ops-number">{formatUsageYen(organization.estimated_cost_jpy_micros)}</td>
                    <td className="ops-number">{formatUsageYen(organization.unsettled_reservation_jpy_micros)}</td>
                    <td><AiKeyStatusList statuses={organization.ai_keys} /></td>
                    <td><FeatureSuspensionControls organization={organization} onChanged={onOrganizationChanged} /></td>
                    <td><QuotaGrantControls organization={organization} onChanged={onOrganizationChanged} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <SkippedRowsNote count={skipped} name="園" />
    </section>
  );
}

function membershipText(user: OpsUser, organizationNames: ReadonlyMap<string, string>): string {
  if (user.memberships.length === 0) return "所属なし";
  return user.memberships.map((membership) =>
    `${organizationNames.get(membership.organization_id) ?? membership.organization_id}：${ROLE_LABELS[membership.role]}（${MEMBERSHIP_LABELS[membership.status]}）`,
  ).join("、");
}

function UsersSection({ users, skipped, truncated, organizationNames }: {
  users: readonly OpsUser[];
  skipped: number;
  truncated: boolean;
  organizationNames: ReadonlyMap<string, string>;
}) {
  return (
    <section className="ops-section" aria-labelledby="ops-users-title">
      <h2 id="ops-users-title">ユーザーと所属</h2>
      {truncated ? <p className="ops-note" role="status">ユーザーが多いため、登録の新しい順に{users.length}人だけ表示しています。</p> : null}
      {users.length === 0 ? (skipped > 0 ? null : <p>ユーザーはまだいません。</p>) : (
        <div className="ops-table-scroll">
          <table className="ops-table">
            <thead>
              <tr><th scope="col">メールアドレス</th><th scope="col">アカウント</th><th scope="col">メール確認</th><th scope="col">所属</th></tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id}>
                  <th scope="row">{user.email}<span className="ops-id">{user.id}</span></th>
                  <td>{LIFECYCLE_LABELS[user.account_status]}</td>
                  <td>{user.email_verified ? "確認済み" : "未確認"}</td>
                  <td>{membershipText(user, organizationNames)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <SkippedRowsNote count={skipped} name="ユーザー" />
    </section>
  );
}

function ErrorsSection({ errors, skipped, truncated, period }: { errors: readonly OpsErrorGroup[]; skipped: number; truncated: boolean; period: string }) {
  return (
    <section className="ops-section" aria-labelledby="ops-errors-title">
      <h2 id="ops-errors-title">エラー分類（{formatOpsPeriod(period)}）</h2>
      <p className="ops-note">AI App の実行で、失敗・拒否・空の出力になった件数です。入力と結果の本文は表示しません。</p>
      {truncated ? <p className="ops-note" role="status">分類が多いため、件数の多い順に{errors.length}種類だけ表示しています。</p> : null}
      {errors.length === 0 ? (skipped > 0 ? null : <p>今月はまだエラーがありません。</p>) : (
        <div className="ops-table-scroll">
          <table className="ops-table">
            <thead>
              <tr><th scope="col">AI App</th><th scope="col">結果</th><th scope="col">分類</th><th scope="col">件数</th></tr>
            </thead>
            <tbody>
              {errors.map((group) => (
                <tr key={JSON.stringify([group.feature_id, group.outcome_kind, group.outcome_code])}>
                  <th scope="row">{featureLabel(group.feature_id)}<span className="ops-id">{group.feature_id}</span></th>
                  <td>{OUTCOME_LABELS[group.outcome_kind]}</td>
                  <td><code>{group.outcome_code ?? "なし"}</code></td>
                  <td className="ops-number">{group.count.toLocaleString("ja-JP")}件</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <SkippedRowsNote count={skipped} name="エラー分類" />
    </section>
  );
}

function ClientErrorsSection({ groups, skipped, truncated, period }: {
  groups: readonly OpsClientErrorGroup[];
  skipped: number;
  truncated: boolean;
  period: string;
}) {
  return (
    <section className="ops-section" aria-labelledby="ops-client-errors-title">
      <h2 id="ops-client-errors-title">画面の予期しないエラー（{formatOpsPeriod(period)}）</h2>
      <p className="ops-note">メール確認済みのログイン中の利用者の画面で起きた予期しないエラーの件数です。エラーの文面・入力内容・利用者は記録していません。画面を開くたびに、同じ種類は1回、合わせて5種類まで数えます。</p>
      {truncated ? <p className="ops-note" role="status">種類が多いため、件数の多い順に{groups.length}種類だけ表示しています。</p> : null}
      {groups.length === 0 ? (skipped > 0 ? null : <p>今月はまだ記録がありません。</p>) : (
        <div className="ops-table-scroll">
          <table className="ops-table">
            <thead>
              <tr><th scope="col">画面</th><th scope="col">起きた所</th><th scope="col">種類</th><th scope="col">件数</th></tr>
            </thead>
            <tbody>
              {groups.map((group) => (
                <tr key={JSON.stringify([group.screen, group.source, group.kind])}>
                  <th scope="row">{CLIENT_ERROR_SCREEN_LABELS[group.screen]}<span className="ops-id">{group.screen}</span></th>
                  <td>{CLIENT_ERROR_SOURCE_LABELS[group.source]}</td>
                  <td><code>{group.kind}</code></td>
                  <td className="ops-number">{group.count.toLocaleString("ja-JP")}件</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <SkippedRowsNote count={skipped} name="エラーの種類" />
    </section>
  );
}

function auditTarget(log: OpsAuditLog): string {
  if (log.target_type === null || log.target_id === null) return "なし";
  const target = `${log.target_type}：${log.target_id}`;
  if (log.support_grant_id !== null) return `${target} / 許可 ${log.support_grant_id}`;
  if (log.feature_id === null) return target;
  const feature = `${target} / ${featureLabel(log.feature_id)}`;
  if (log.quota_grant === null) return feature;
  const grant = log.quota_grant;
  return `${feature} / 一時追加枠 ${grant.user_credits.toLocaleString("ja-JP")}回・${formatQuotaGrantLastDay(grant.expires_at)}（枠 ${grant.id}）`;
}

function AuditSection({ logs, skipped, organizationNames }: { logs: readonly OpsAuditLog[]; skipped: number; organizationNames: ReadonlyMap<string, string> }) {
  return (
    <section className="ops-section" aria-labelledby="ops-audit-title">
      <h2 id="ops-audit-title">監査ログ</h2>
      <p className="ops-note">新しい順に{logs.length}件です。この画面を開くたびに「運営」の行が1件残り、次に開いたときに表示されます。</p>
      <div className="ops-table-scroll">
        <table className="ops-table">
          <thead>
            <tr><th scope="col">日時（日本時間）</th><th scope="col">範囲</th><th scope="col">操作者</th><th scope="col">操作</th><th scope="col">対象</th><th scope="col">理由</th><th scope="col">結果</th></tr>
          </thead>
          <tbody>
            {logs.map((log) => (
              <tr key={JSON.stringify([log.scope, log.id])}>
                <td className="ops-number">{formatJstDateTime(log.created_at)}</td>
                <td>{log.scope === "operator" ? "運営" : organizationNames.get(log.organization_id) ?? log.organization_id}</td>
                <td><span className="ops-id">{log.actor_user_id ?? "システム"}</span></td>
                <td><code>{log.action}</code></td>
                <td><span className="ops-id">{auditTarget(log)}</span></td>
                <td className="ops-reason-cell">{log.reason ?? "なし"}</td>
                <td>{log.result ?? "なし"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <SkippedRowsNote count={skipped} name="監査ログ" />
    </section>
  );
}

export function OpsOverviewView({ overview, onRefresh, onOrganizationChanged }: {
  overview: ShownOpsOverview;
  onRefresh: () => void;
  onOrganizationChanged: (change: ShownOpsOrganizationChange) => void;
}) {
  const organizationNames = new Map(overview.organizations.map((organization) => [organization.id, organization.name]));
  return (
    <>
      <div className="ops-toolbar">
        <p className="ops-note">{formatJstDateTime(overview.as_of)} 時点（日本時間）</p>
        <button type="button" className="secondary-button" onClick={onRefresh}>最新の情報を取得</button>
      </div>
      <OrganizationsSection organizations={overview.organizations} skipped={overview.skipped_organizations} truncated={overview.organizations_truncated} onOrganizationChanged={onOrganizationChanged} />
      <UsersSection users={overview.users} skipped={overview.skipped_users} truncated={overview.users_truncated} organizationNames={organizationNames} />
      {overview.skipped_rows > 0 ? (
        <p className="ops-note" role="status">形が想定と違う記録が{overview.skipped_rows.toLocaleString("ja-JP")}件あり、表示していません。</p>
      ) : null}
      <ErrorsSection errors={overview.errors} skipped={overview.skipped_errors} truncated={overview.errors_truncated} period={overview.period} />
      <ClientErrorsSection groups={overview.client_errors} skipped={overview.skipped_client_errors} truncated={overview.client_errors_truncated} period={overview.period} />
      <AuditSection logs={overview.audit_logs} skipped={overview.skipped_audit_logs} organizationNames={organizationNames} />
      <p className="ops-note">この画面で変えられるのは、園の新設申請の承認・却下、園ごとの AI App の停止・再開、期限つきの一時追加枠だけです。通常の利用枠、本番の Prompt・モデル・安全設定はここでは変えられません。止めても、受付済みの実行は最後まで進みます。一時追加枠は期限の日が終わると自動で元の枠に戻り、内部の原価の上限も同じ割合で広がります。</p>
    </>
  );
}
