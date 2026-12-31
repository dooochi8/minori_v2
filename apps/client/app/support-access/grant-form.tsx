import {
  SUPPORT_GRANT_REASON_MAX_LENGTH,
  SUPPORT_VIEW_CONSENT_VERSION,
  validateSupportGrantInput,
  type SupportGrant,
  type SupportGrantInput,
} from "@minori/contracts";
import { useId, useRef, useState, type FormEvent } from "react";

import { useFocusOnChange } from "../platform/use-focus-on-change.js";
import {
  createSupportGrant,
  SUPPORT_GRANT_PERIODS,
  type SupportAccessRequest,
  type SupportGrantPeriod,
  type SupportGrantTarget,
} from "./model";

type Submission = Readonly<{ input: SupportGrantInput; key: string }>;

const FIRST_PERIOD: SupportGrantPeriod = SUPPORT_GRANT_PERIODS[0];

const INPUT_MESSAGES = {
  invalid: "担当者コードを確認してください。サポートから届いたコードをそのまま貼り付けてください。",
  invalid_reason: `相談の内容を${SUPPORT_GRANT_REASON_MAX_LENGTH}文字以内で入力してください。`,
  invalid_expiry: "期限を決められませんでした。この端末の日付と時刻を確認してください。",
  stale_version: "説明の文面が新しくなりました。画面を再読み込みしてから許可してください。",
} as const;

const UNAVAILABLE_MESSAGE = "許可できたか確認できませんでした。接続を確認して、もう一度「この内容で許可する」を押してください。同じ許可が二重に増えることはありません。";

export function SupportGrantForm({ organizationId, target, shows, request, now, onGranted, onCancel }: {
  readonly organizationId: string;
  readonly target: SupportGrantTarget;
  readonly shows: string;
  readonly request: SupportAccessRequest;
  readonly now: () => number;
  readonly onGranted: (grant: SupportGrant) => void;
  readonly onCancel: () => void;
}) {
  const fieldId = useId();
  const operatorRef = useRef<HTMLInputElement>(null);
  const [operatorId, setOperatorId] = useState("");
  const [reason, setReason] = useState("");
  const [period, setPeriod] = useState(FIRST_PERIOD);
  const [unconfirmed, setUnconfirmed] = useState<Submission | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useFocusOnChange(fieldId, () => operatorRef.current);

  function edited() {
    setUnconfirmed(null);
    setError(null);
  }

  function nextSubmission(): Submission | null {
    if (unconfirmed !== null) return unconfirmed;
    const nowEpochMs = now();
    const validation = validateSupportGrantInput({
      organization_id: organizationId,
      resource_type: target.resourceType,
      resource_ids: [target.resourceId],
      operator_id: operatorId.trim(),
      reason,
      expires_at: new Date(nowEpochMs + period.ms).toISOString(),
      consent_version: SUPPORT_VIEW_CONSENT_VERSION,
    }, nowEpochMs);
    if (validation.ok) return { input: validation.value, key: crypto.randomUUID() };
    setError(INPUT_MESSAGES[validation.reason]);
    return null;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const submission = nextSubmission();
    if (submission === null) return;
    setBusy(true);
    setError(null);
    const result = await createSupportGrant(submission.input, submission.key, request).catch(() => ({ kind: "unavailable" }) as const);
    setBusy(false);
    if (result.kind === "ready") {
      const { input } = submission;
      onGranted({
        id: result.value.grant_id,
        organization_id: input.organization_id,
        resource_type: input.resource_type,
        resource_ids: input.resource_ids,
        reason: input.reason,
        granted_at: new Date(now()).toISOString(),
        expires_at: result.value.expires_at,
        granted_by_viewer: true,
      });
      return;
    }
    setUnconfirmed(result.kind === "unavailable" ? submission : null);
    setError(result.kind === "unavailable" ? UNAVAILABLE_MESSAGE : result.message);
  }

  return (
    <form className="support-access-form" noValidate onSubmit={(event) => void submit(event)}>
      <p><strong>見せるもの：</strong>{shows}</p>
      <label htmlFor={`${fieldId}-operator`}>担当者コード</label>
      <p id={`${fieldId}-operator-note`} className="support-access__note">問い合わせへの返信に書かれています。コードの担当者1人だけが見られます。</p>
      <input
        id={`${fieldId}-operator`}
        ref={operatorRef}
        type="text"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        aria-describedby={`${fieldId}-operator-note`}
        value={operatorId}
        disabled={busy}
        onChange={(event) => { setOperatorId(event.target.value); edited(); }}
      />
      <label htmlFor={`${fieldId}-reason`}>相談の内容</label>
      <p id={`${fieldId}-reason-note`} className="support-access__note">担当者に見えます。子どもや保護者の名前は書かないでください。</p>
      <textarea
        id={`${fieldId}-reason`}
        maxLength={SUPPORT_GRANT_REASON_MAX_LENGTH}
        aria-describedby={`${fieldId}-reason-note`}
        value={reason}
        disabled={busy}
        onChange={(event) => { setReason(event.target.value); edited(); }}
      />
      <label htmlFor={`${fieldId}-period`}>見られる期間</label>
      <select
        id={`${fieldId}-period`}
        value={period.id}
        disabled={busy}
        onChange={(event) => {
          setPeriod(SUPPORT_GRANT_PERIODS.find((candidate) => candidate.id === event.target.value) ?? FIRST_PERIOD);
          edited();
        }}
      >
        {SUPPORT_GRANT_PERIODS.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.label}</option>)}
      </select>
      {error === null ? null : <p className="form-message form-message--error" role="alert">{error}</p>}
      <div className="support-access__actions">
        <button type="submit" disabled={busy}>{busy ? "許可しています…" : "この内容で許可する"}</button>
        <button className="secondary-button" type="button" disabled={busy} onClick={onCancel}>やめる</button>
      </div>
    </form>
  );
}
