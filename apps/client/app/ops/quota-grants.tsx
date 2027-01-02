import {
  CORE6_FEATURE_IDS,
  CORE6_FEATURES,
  jstDateAfterDays,
  OPS_CHANGE_REASON_MAX_LENGTH,
  OPS_CHANGE_REASON_MESSAGE,
  OPS_QUOTA_GRANT_INPUT_MESSAGE,
  OPS_QUOTA_GRANT_MAX_CREDITS,
  OPS_QUOTA_GRANT_MAX_DAYS,
  validateOpsChangeReason,
  validateOpsQuotaGrantInput,
  type Core6FeatureId,
  type OpsQuotaGrant,
  type ShownOpsOrganization,
  type ShownOpsQuotaGrants,
} from "@minori/contracts";
import { useState } from "react";

import { featureLabel } from "../ai-results/labels";
import { systemNow } from "../platform/system-now.js";
import { SkippedRowsNote } from "../skipped-rows-note";
import { createQuotaGrant, formatQuotaGrantLastDay, revokeQuotaGrant, type QuotaGrantChangeResult } from "./model";

const CHANGE_UNAVAILABLE: QuotaGrantChangeResult = { kind: "unavailable" };
const FIRST_FEATURE_ID = CORE6_FEATURES[0].id;

type Message = Readonly<{ kind: "error" | "done"; text: string }>;

function describe(result: QuotaGrantChangeResult, done: string): Message {
  if (result.kind === "changed") return { kind: "done", text: done };
  if (result.kind === "refused") return { kind: "error", text: `${result.message}「最新の情報を取得」で読み込み直してください。` };
  return { kind: "error", text: "操作を完了できませんでした。時間をおいて、もう一度操作してください。" };
}

function RevokeConfirmation({ grant, idPrefix, busy, onConfirm, onCancel }: {
  grant: OpsQuotaGrant;
  idPrefix: string;
  busy: boolean;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState("");
  const [invalid, setInvalid] = useState(false);
  const reasonId = `${idPrefix}-revoke-${grant.id}`;
  return (
    <div className="ops-decision" role="group" aria-label="一時追加枠の取り消しの確認">
      <p className="ops-note">取り消すと、すぐに元の利用枠に戻ります。元に戻せません。</p>
      <label htmlFor={reasonId}>取り消す理由（監査ログに残ります）</label>
      <textarea
        id={reasonId}
        value={reason}
        maxLength={OPS_CHANGE_REASON_MAX_LENGTH}
        disabled={busy}
        onChange={(event) => { setReason(event.target.value); setInvalid(false); }}
      />
      {invalid ? <p className="form-message form-message--error" role="alert">{OPS_CHANGE_REASON_MESSAGE}</p> : null}
      <div className="ops-decision__actions">
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            const validation = validateOpsChangeReason({ reason });
            if (!validation.ok) {
              setInvalid(true);
              return;
            }
            onConfirm(validation.value.reason);
          }}
        >
          取り消しを確定する
        </button>
        <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>やめる</button>
      </div>
    </div>
  );
}

export function QuotaGrantControls({ organization, onChanged, now = systemNow }: {
  organization: ShownOpsOrganization;
  onChanged: (organization: ShownOpsQuotaGrants) => void;
  now?: () => number;
}) {
  const [featureId, setFeatureId] = useState<Core6FeatureId>(FIRST_FEATURE_ID);
  const [credits, setCredits] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const idPrefix = `ops-quota-${organization.id}`;
  const renderedAt = now();

  const settle = (result: QuotaGrantChangeResult, done: string) => {
    setBusy(false);
    setMessage(describe(result, done));
    if (result.kind !== "changed") return;
    onChanged(result.organization);
  };

  const grant = () => {
    const input = validateOpsQuotaGrantInput({ user_credits: Number(credits), expires_on: expiresOn, reason }, now());
    if (!input.ok) {
      setMessage({ kind: "error", text: OPS_QUOTA_GRANT_INPUT_MESSAGE });
      return;
    }
    setBusy(true);
    setMessage(null);
    void createQuotaGrant(organization.id, featureId, { userCredits: input.value.userCredits, expiresOn, reason: input.value.reason })
      .catch(() => CHANGE_UNAVAILABLE)
      .then((result) => {
        if (result.kind === "changed") {
          setCredits("");
          setExpiresOn("");
          setReason("");
        }
        settle(result, `${featureLabel(featureId)}に一時追加枠を付けました。`);
      });
  };

  const revoke = (target: OpsQuotaGrant, revokeReason: string) => {
    setBusy(true);
    setMessage(null);
    void revokeQuotaGrant(organization.id, target.id, revokeReason)
      .catch(() => CHANGE_UNAVAILABLE)
      .then((result) => {
        if (result.kind === "changed") setConfirming(null);
        settle(result, `${featureLabel(target.feature_id)}の一時追加枠を取り消しました。`);
      });
  };

  return (
    <div className="ops-decision">
      {organization.quota_grants.length === 0 ? (organization.skipped_quota_grants > 0 ? null : <p className="ops-note">一時追加枠はありません。</p>) : (
        <ul className="ops-suspensions">
          {organization.quota_grants.map((item) => (
            <li key={item.id}>
              <strong>{featureLabel(item.feature_id)}</strong>：職員1人あたり月に{item.user_credits.toLocaleString("ja-JP")}回追加（{formatQuotaGrantLastDay(item.expires_at)}）
              <span className="ops-reason">{item.reason}</span>
              {confirming === item.id ? (
                <RevokeConfirmation
                  grant={item}
                  idPrefix={idPrefix}
                  busy={busy}
                  onConfirm={(revokeReason) => revoke(item, revokeReason)}
                  onCancel={() => setConfirming(null)}
                />
              ) : (
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy}
                  aria-label={`${featureLabel(item.feature_id)}の一時追加枠（${formatQuotaGrantLastDay(item.expires_at)}）を取り消す`}
                  onClick={() => { setConfirming(item.id); setMessage(null); }}
                >
                  取り消す
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <SkippedRowsNote count={organization.skipped_quota_grants} name="一時追加枠" />
      <label htmlFor={`${idPrefix}-app`}>一時追加枠の AI App</label>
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
      <label htmlFor={`${idPrefix}-credits`}>職員1人あたり月に足す回数（1〜{OPS_QUOTA_GRANT_MAX_CREDITS}）</label>
      <input
        id={`${idPrefix}-credits`}
        type="number"
        inputMode="numeric"
        min={1}
        max={OPS_QUOTA_GRANT_MAX_CREDITS}
        value={credits}
        disabled={busy}
        onChange={(event) => { setCredits(event.target.value); setMessage(null); }}
      />
      <label htmlFor={`${idPrefix}-expires`}>最後の日（この日の終わりまで）</label>
      <input
        id={`${idPrefix}-expires`}
        type="date"
        min={jstDateAfterDays(renderedAt, 1)}
        max={jstDateAfterDays(renderedAt, OPS_QUOTA_GRANT_MAX_DAYS)}
        value={expiresOn}
        disabled={busy}
        onChange={(event) => { setExpiresOn(event.target.value); setMessage(null); }}
      />
      <label htmlFor={`${idPrefix}-reason`}>付ける理由（監査ログに残ります）</label>
      <textarea
        id={`${idPrefix}-reason`}
        value={reason}
        maxLength={OPS_CHANGE_REASON_MAX_LENGTH}
        disabled={busy}
        onChange={(event) => { setReason(event.target.value); setMessage(null); }}
      />
      <div className="ops-decision__actions">
        <button type="button" className="secondary-button" disabled={busy} onClick={grant}>一時追加枠を付ける</button>
      </div>
      {message === null ? null : (
        <p className={`form-message form-message--${message.kind === "error" ? "error" : "accepted"}`} role={message.kind === "error" ? "alert" : "status"}>{message.text}</p>
      )}
    </div>
  );
}
