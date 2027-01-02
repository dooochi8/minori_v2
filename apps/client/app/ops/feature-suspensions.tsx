import {
  CORE6_FEATURE_IDS,
  CORE6_FEATURES,
  OPS_CHANGE_REASON_MAX_LENGTH,
  OPS_CHANGE_REASON_MESSAGE,
  validateOpsChangeReason,
  type Core6FeatureId,
  type ShownOpsFeatureSuspensions,
  type ShownOpsOrganization,
} from "@minori/contracts";
import { useState } from "react";

import { featureLabel } from "../ai-results/labels";
import { formatJstDateTime } from "../jst-time";
import { SkippedRowsNote } from "../skipped-rows-note";
import { changeFeatureSuspension, type FeatureSuspensionChangeResult } from "./model";

const CHANGE_UNAVAILABLE: FeatureSuspensionChangeResult = { kind: "unavailable" };
const FIRST_FEATURE_ID = CORE6_FEATURES[0].id;

export function FeatureSuspensionControls({ organization, onChanged }: {
  organization: ShownOpsOrganization;
  onChanged: (organization: ShownOpsFeatureSuspensions) => void;
}) {
  const [featureId, setFeatureId] = useState<Core6FeatureId>(FIRST_FEATURE_ID);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Readonly<{ kind: "error" | "done"; text: string }> | null>(null);
  const suspended = organization.feature_suspensions.some((suspension) => suspension.feature_id === featureId);
  const idPrefix = `ops-feature-${organization.id}`;

  const submit = () => {
    const validation = validateOpsChangeReason({ reason });
    if (!validation.ok) {
      setMessage({ kind: "error", text: OPS_CHANGE_REASON_MESSAGE });
      return;
    }
    const change = suspended ? "resume" : "suspend";
    setBusy(true);
    setMessage(null);
    void changeFeatureSuspension(organization.id, featureId, change, validation.value.reason)
      .catch(() => CHANGE_UNAVAILABLE)
      .then((result) => {
        setBusy(false);
        if (result.kind === "changed") {
          setReason("");
          setMessage({ kind: "done", text: `${featureLabel(featureId)}を${change === "suspend" ? "止めました" : "使えるように戻しました"}。` });
          onChanged(result.organization);
        } else if (result.kind === "refused") {
          setMessage({ kind: "error", text: `${result.message}「最新の情報を取得」で読み込み直してください。` });
        } else {
          setMessage({ kind: "error", text: "操作を完了できませんでした。時間をおいて、もう一度操作してください。" });
        }
      });
  };

  return (
    <div className="ops-decision">
      {organization.feature_suspensions.length === 0 ? (organization.skipped_feature_suspensions > 0 ? null : <p className="ops-note">止めている AI App はありません。</p>) : (
        <ul className="ops-suspensions">
          {organization.feature_suspensions.map((suspension) => (
            <li key={suspension.feature_id}>
              <strong>{featureLabel(suspension.feature_id)}</strong>を停止中
              <span className="ops-reason">{suspension.reason}</span>
              <span className="ops-id">{formatJstDateTime(suspension.suspended_at)}</span>
            </li>
          ))}
        </ul>
      )}
      <SkippedRowsNote count={organization.skipped_feature_suspensions} name="停止中の AI App" />
      <label htmlFor={`${idPrefix}-app`}>AI App</label>
      <select
        id={`${idPrefix}-app`}
        value={featureId}
        disabled={busy}
        onChange={(event) => {
          const next = CORE6_FEATURE_IDS.find((candidate) => candidate === event.target.value);
          if (next !== undefined) setFeatureId(next);
          setMessage(null);
        }}
      >
        {CORE6_FEATURE_IDS.map((candidate) => <option key={candidate} value={candidate}>{featureLabel(candidate)}</option>)}
      </select>
      <label htmlFor={`${idPrefix}-reason`}>理由（監査ログに残ります）</label>
      <textarea
        id={`${idPrefix}-reason`}
        value={reason}
        maxLength={OPS_CHANGE_REASON_MAX_LENGTH}
        disabled={busy}
        onChange={(event) => { setReason(event.target.value); setMessage(null); }}
      />
      <div className="ops-decision__actions">
        <button type="button" className={suspended ? undefined : "secondary-button"} disabled={busy} onClick={submit}>
          {suspended ? "使えるように戻す" : "この園で止める"}
        </button>
      </div>
      {message === null ? null : (
        <p className={`form-message form-message--${message.kind === "error" ? "error" : "accepted"}`} role={message.kind === "error" ? "alert" : "status"}>{message.text}</p>
      )}
    </div>
  );
}
