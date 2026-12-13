import {
  ORGANIZATION_APPLICATION_REJECTION_REASON_MAX_LENGTH,
  validateOrganizationApplicationRejection,
  type OpsOrganizationApplication,
} from "@minori/contracts";
import { useState } from "react";

import { formatOpsTimestamp } from "../ops/model";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import {
  APPLICATION_STATUS_LABELS,
  decideApplication,
  fetchOpsApplications,
  type ApplicationDecision,
  type DecideApplicationResult,
  type OpsApplicationsResult,
} from "./model";

type ListState = OpsApplicationsResult | Readonly<{ kind: "loading" }>;
const DECISION_UNAVAILABLE: DecideApplicationResult = { kind: "unavailable" };

function PendingDecision({ application, onDecided }: { application: OpsOrganizationApplication; onDecided: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reasonId = `ops-application-reason-${application.id}`;

  const run = (decision: ApplicationDecision) => {
    setBusy(true);
    setError(null);
    void decideApplication(application.id, decision).catch(() => DECISION_UNAVAILABLE).then((result) => {
      setBusy(false);
      if (result.kind === "decided") onDecided();
      else if (result.kind === "rejected") setError(result.message);
      else if (result.kind === "not_found") setError("申請が見つからないか、運営者として確認できません。読み込み直してください。");
      else setError("操作を完了できませんでした。時間をおいて、もう一度操作してください。");
    });
  };
  const reject = () => {
    const validation = validateOrganizationApplicationRejection({ reason });
    if (!validation.ok) {
      setError("却下の理由を500文字以内で入力してください。");
      return;
    }
    run({ action: "reject", reason: validation.value.reason });
  };

  return (
    <div className="ops-decision">
      <label htmlFor={reasonId}>却下するときの理由（申請者に表示します）</label>
      <textarea
        id={reasonId}
        value={reason}
        maxLength={ORGANIZATION_APPLICATION_REJECTION_REASON_MAX_LENGTH}
        onChange={(event) => setReason(event.target.value)}
        disabled={busy}
      />
      <div className="ops-decision__actions">
        <button type="button" disabled={busy} onClick={() => run({ action: "approve" })}>承認して園を作る</button>
        <button className="secondary-button" type="button" disabled={busy} onClick={reject}>却下する</button>
      </div>
      {error !== null ? <p className="form-message form-message--error" role="alert">{error}</p> : null}
    </div>
  );
}

export function OpsApplicationsSection() {
  const [state, setState] = useState<ListState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  useKeyedSubscription(String(attempt), (signal) => {
    void fetchOpsApplications(signal).then((result) => {
      if (!signal.aborted) setState(result);
    }).catch(() => {
      if (!signal.aborted) setState({ kind: "unavailable" });
    });
  });
  const reload = () => {
    setState({ kind: "loading" });
    setAttempt((value) => value + 1);
  };

  return (
    <section className="ops-section" aria-labelledby="ops-applications-title">
      <h2 id="ops-applications-title">園の新設申請</h2>
      {state.kind === "loading" ? <p role="status" className="ops-note">読み込んでいます…</p> : null}
      {state.kind === "not_found" || state.kind === "unavailable" ? (
        <div role="alert">
          <p className="ops-note">申請の一覧を取得できません。</p>
          <button className="secondary-button" type="button" onClick={reload}>もう一度取得する</button>
        </div>
      ) : null}
      {state.kind === "ready" && state.value.truncated ? (
        <p className="ops-note" role="status">申請が多いため、審査中を先に{state.value.applications.length}件だけ表示しています。</p>
      ) : null}
      {state.kind === "ready" && state.value.applications.length === 0 ? <p>申請はまだありません。</p> : null}
      {state.kind === "ready" && state.value.applications.length > 0 ? (
        <div className="ops-table-scroll">
          <table className="ops-table">
            <thead>
              <tr><th scope="col">園名・都道府県</th><th scope="col">申請者</th><th scope="col">状態</th><th scope="col">操作・結果</th></tr>
            </thead>
            <tbody>
              {state.value.applications.map((application) => (
                <tr key={application.id}>
                  <th scope="row">
                    {application.organization_name}
                    <span className="ops-id">{application.prefecture}・申請 {formatOpsTimestamp(application.created_at)}</span>
                  </th>
                  <td>
                    {application.applicant_role}
                    <span className="ops-id">{application.contact_email}</span>
                    <span className="ops-id">{application.applicant_user_id}</span>
                  </td>
                  <td>{APPLICATION_STATUS_LABELS[application.status]}</td>
                  <td>
                    {application.status === "pending" ? <PendingDecision application={application} onDecided={reload} /> : null}
                    {application.status === "approved" ? <span className="ops-id">園 {application.organization_id}・{formatOpsTimestamp(application.decided_at)}</span> : null}
                    {application.status === "rejected" ? <span>{application.rejection_reason}<span className="ops-id">{formatOpsTimestamp(application.decided_at)}</span></span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
