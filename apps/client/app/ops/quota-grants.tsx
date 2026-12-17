import {
  CORE6_FEATURE_IDS,
  CORE6_FEATURES,
  OPS_CHANGE_REASON_MAX_LENGTH,
  OPS_CHANGE_REASON_MESSAGE,
  OPS_QUOTA_GRANT_INPUT_MESSAGE,
  OPS_QUOTA_GRANT_MAX_CREDITS,
  OPS_QUOTA_GRANT_MAX_DAYS,
  validateOpsChangeReason,
  validateOpsQuotaGrantInput,
  type Core6FeatureId,
  type OpsOrganization,
  type OpsOrganizationQuotaGrants,
  type OpsQuotaGrant,
} from "@minori/contracts";
import { useState } from "react";

import { featureLabel } from "../ai-results/components";
import { createQuotaGrant, jstDateAfterDays, revokeQuotaGrant, type QuotaGrantChangeResult } from "./model";

const CHANGE_UNAVAILABLE: QuotaGrantChangeResult = { kind: "unavailable" };
const FIRST_FEATURE_ID = CORE6_FEATURES[0].id;

export function formatGrantLastDay(grant: OpsQuotaGrant): string {
  const lastDay = jstDateAfterDays(Date.parse(grant.expires_at) - 1, 0);
  const [, month, day] = lastDay.split("-");
  return `${Number(month)}月${Number(day)}日まで`;
}

type Message = Readonly<{ kind: "error" | "done"; text: string }>;

function describe(result: QuotaGrantChangeResult, done: string): Message {
  if (result.kind === "changed") return { kind: "done", text: done };
  if (result.kind === "refused") return { kind: "error", text: `${result.message}「最新の情報を取得」で読み込み直してください。` };
  return { kind: "error", text: "操作を完了できませんでした。時間をおいて、もう一度操作してください。" };
}

export function QuotaGrantControls({ organization, asOf, onChanged }: {
  organization: OpsOrganization;
  asOf: string;
  onChanged: (organization: OpsOrganizationQuotaGrants) => void;
}) {
  const asOfEpochMs = Date.parse(asOf);
  const firstDay = jstDateAfterDays(asOfEpochMs, 1);
  const lastDay = jstDateAfterDays(asOfEpochMs, OPS_QUOTA_GRANT_MAX_DAYS);
  const [featureId, setFeatureId] = useState<Core6FeatureId>(FIRST_FEATURE_ID);
  const [credits, setCredits] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const idPrefix = `ops-quota-${organization.id}`;

  const settle = (result: QuotaGrantChangeResult, done: string) => {
    setBusy(false);
    setMessage(describe(result, done));
    if (result.kind !== "changed") return;
    setReason("");
    onChanged(result.organization);
  };

  const grant = () => {
    const input = validateOpsQuotaGrantInput({ user_credits: Number(credits), expires_on: expiresOn, reason }, asOfEpochMs);
    if (credits.trim() === "" || !input.ok) {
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
        }
        settle(result, `${featureLabel(featureId)}に一時追加枠を付けました。`);
      });
  };

  const revoke = (target: OpsQuotaGrant) => {
    const validation = validateOpsChangeReason({ reason });
    if (!validation.ok) {
      setMessage({ kind: "error", text: OPS_CHANGE_REASON_MESSAGE });
      return;
    }
    setBusy(true);
    setMessage(null);
    void revokeQuotaGrant(organization.id, target.id, validation.value.reason)
      .catch(() => CHANGE_UNAVAILABLE)
      .then((result) => settle(result, `${featureLabel(target.feature_id)}の一時追加枠を取り消しました。`));
  };

  return (
    <div className="ops-decision">
      {organization.quota_grants.length === 0 ? <p className="ops-note">一時追加枠はありません。</p> : (
        <ul className="ops-suspensions">
          {organization.quota_grants.map((item) => (
            <li key={item.id}>
              <strong>{featureLabel(item.feature_id)}</strong>：職員1人あたり月に{item.user_credits.toLocaleString("ja-JP")}回追加（{formatGrantLastDay(item)}）
              <span className="ops-reason">{item.reason}</span>
              <button type="button" className="secondary-button" disabled={busy} onClick={() => revoke(item)}>取り消す</button>
            </li>
          ))}
        </ul>
      )}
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
        min={firstDay}
        max={lastDay}
        value={expiresOn}
        disabled={busy}
        onChange={(event) => { setExpiresOn(event.target.value); setMessage(null); }}
      />
      <label htmlFor={`${idPrefix}-reason`}>理由（付ける・取り消すとき必須。監査ログに残ります）</label>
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
