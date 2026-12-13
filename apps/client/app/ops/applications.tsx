import {
  ORGANIZATION_APPLICATION_REJECTION_REASON_MAX_LENGTH,
  REJECTION_REASON_MESSAGE,
  validateRejectionReason,
  type OpsOrganizationApplication,
} from "@minori/contracts";
import { useState } from "react";

import {
  APPLICATION_STATUS_LABELS,
  decideApplication,
  fetchOpsApplications,
  type ApplicationDecision,
  type DecideApplicationResult,
  type OpsApplicationsResult,
} from "../garden-applications/model";
import { formatJstDateTime } from "../jst-time";
import { useReloadableResource } from "../platform/use-reloadable-resource.js";

const LIST_UNAVAILABLE: OpsApplicationsResult = { kind: "unavailable" };
const DECISION_UNAVAILABLE: DecideApplicationResult = { kind: "unavailable" };
const STALE_DECISION_CODES: ReadonlySet<string> = new Set(["ORGANIZATION_APPLICATION_DECIDED"]);

function PendingDecision({ application, onDecided, onStale }: {
  application: OpsOrganizationApplication;
  onDecided: (decided: OpsOrganizationApplication) => void;
  onStale: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmingApproval, setConfirmingApproval] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reasonId = `ops-application-reason-${application.id}`;

  const run = (decision: ApplicationDecision) => {
    setBusy(true);
    setError(null);
    void decideApplication(application.id, decision).catch(() => DECISION_UNAVAILABLE).then((result) => {
      setBusy(false);
      setConfirmingApproval(false);
      if (result.kind === "decided") onDecided(result.application);
      else if (result.kind === "refused" && STALE_DECISION_CODES.has(result.code)) onStale();
      else if (result.kind === "refused") setError(result.message);
      else if (result.kind === "not_found") setError("申請が見つからないか、運営者として確認できません。読み込み直してください。");
      else setError("操作を完了できませんでした。時間をおいて、もう一度操作してください。");
    });
  };
  const reject = () => {
    const validation = validateRejectionReason({ reason });
    if (!validation.ok) {
      setError(REJECTION_REASON_MESSAGE);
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
        onChange={(event) => { setReason(event.target.value); setError(null); }}
        disabled={busy}
      />
      {confirmingApproval ? (
        <div className="ops-decision__actions" role="group" aria-label="承認の確認">
          <p className="ops-note">「{application.organization_name}」を作り、申請者を管理者にします。取り消せません。</p>
          <button type="button" disabled={busy} onClick={() => run({ action: "approve" })}>承認を確定する</button>
          <button className="secondary-button" type="button" disabled={busy} onClick={() => setConfirmingApproval(false)}>やめる</button>
        </div>
      ) : (
        <div className="ops-decision__actions">
          <button type="button" disabled={busy} onClick={() => { setError(null); setConfirmingApproval(true); }}>承認して園を作る</button>
          <button className="secondary-button" type="button" disabled={busy} onClick={reject}>却下する</button>
        </div>
      )}
      {error !== null ? <p className="form-message form-message--error" role="alert">{error}</p> : null}
    </div>
  );
}

export function OpsApplicationsSection() {
  const { state, reload, replace } = useReloadableResource("ops-applications", fetchOpsApplications, () => LIST_UNAVAILABLE);
  const decided = (application: OpsOrganizationApplication) => {
    if (state.kind !== "ready") return;
    replace({
      kind: "ready",
      value: {
        ...state.value,
        applications: state.value.applications.map((item) => (item.id === application.id ? application : item)),
      },
    });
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
                    <span className="ops-id">{application.prefecture}・申請 {formatJstDateTime(application.created_at)}</span>
                  </th>
                  <td>
                    {application.applicant_role}
                    <span className="ops-id">{application.contact_email}</span>
                    <span className="ops-id">{application.applicant_user_id}</span>
                  </td>
                  <td>{APPLICATION_STATUS_LABELS[application.status]}</td>
                  <td>
                    {application.status === "pending" ? <PendingDecision application={application} onDecided={decided} onStale={reload} /> : null}
                    {application.status === "approved" ? <span className="ops-id">園 {application.organization_id}・{formatJstDateTime(application.decided_at)}</span> : null}
                    {application.status === "rejected" ? (
                      <span><span className="ops-reason">{application.rejection_reason}</span><span className="ops-id">{formatJstDateTime(application.decided_at)}</span></span>
                    ) : null}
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
