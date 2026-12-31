import {
  SUPPORT_GRANT_REASON_MAX_LENGTH,
  SUPPORT_VIEW_CONSENT_VERSION,
  SUPPORT_VIEW_EXPLANATION,
  validateSupportGrantInput,
  type SupportGrant,
  type SupportGrantInput,
} from "@minori/contracts";
import { useId, useRef, useState, type FormEvent } from "react";

import type { ApiFetch } from "../platform/api-fetch.js";
import { useFocusOnChange } from "../platform/use-focus-on-change.js";
import {
  createSupportGrant,
  SUPPORT_GRANT_PERIODS,
  type SupportGrantPeriod,
  type SupportGrantTarget,
} from "./model";

type Submission = Readonly<{ input: SupportGrantInput; key: string }>;

type Field = "operator" | "reason" | "period";
type Failure = Readonly<{ field: Field | null; message: string }>;

const FIRST_PERIOD: SupportGrantPeriod = SUPPORT_GRANT_PERIODS[0];

const INPUT_FAILURES = {
  invalid: { field: null, message: "この内容は許可できません。画面を再読み込みしてから、もう一度お試しください。" },
  invalid_operator: { field: "operator", message: "担当者コードを確認してください。サポートから届いたコードをそのまま貼り付けてください。" },
  invalid_reason: { field: "reason", message: `相談の内容は1〜${SUPPORT_GRANT_REASON_MAX_LENGTH}文字で入力してください。タブや、いくつかを組み合わせた絵文字は使えません。` },
  invalid_expiry: { field: "period", message: "期限を決められませんでした。この端末の日付と時刻を確認してください。" },
  stale_version: { field: null, message: "説明の文面が新しくなりました。画面を再読み込みしてから許可してください。" },
} as const satisfies Record<string, Failure>;

const REFUSED_FIELDS: ReadonlyMap<string, Field> = new Map([
  ["SUPPORT_OPERATOR_NOT_FOUND", "operator"],
  ["INVALID_SUPPORT_GRANT_REASON", "reason"],
  ["INVALID_SUPPORT_GRANT_EXPIRY", "period"],
]);

const UNAVAILABLE_MESSAGE = "許可できたか確認できませんでした。接続を確認して、入力を変えずにもう一度「この内容で許可する」を押してください。同じ許可が二重に増えることはありません。";

export function SupportGrantForm({ organizationId, target, busy, request, now, onBusy, onGranted, onUnconfirmed, onCancel }: {
  readonly organizationId: string;
  readonly target: SupportGrantTarget;
  readonly busy: boolean;
  readonly request: ApiFetch;
  readonly now: () => number;
  readonly onBusy: (busy: boolean) => void;
  readonly onGranted: (grant: SupportGrant) => void;
  readonly onUnconfirmed: () => void;
  readonly onCancel: () => void;
}) {
  const fieldId = useId();
  const fields = useRef<Partial<Record<Field, HTMLElement | null>>>({});
  const [operatorId, setOperatorId] = useState("");
  const [reason, setReason] = useState("");
  const [period, setPeriod] = useState(FIRST_PERIOD);
  const [unconfirmed, setUnconfirmed] = useState<Submission | null>(null);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  useFocusOnChange("opened", () => fields.current.operator);
  useFocusOnChange(failure, () => failure?.field == null ? null : fields.current[failure.field]);

  const described = (field: Field) => failure?.field === field
    ? { "aria-invalid": true, "aria-describedby": `${fieldId}-${field}-note ${fieldId}-failure` } as const
    : { "aria-describedby": `${fieldId}-${field}-note` } as const;

  function edited() {
    if (unconfirmed !== null) onUnconfirmed();
    setUnconfirmed(null);
    setFailure(null);
  }

  function cancel() {
    if (unconfirmed !== null) onUnconfirmed();
    onCancel();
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
    setFailure({ ...INPUT_FAILURES[validation.reason] });
    return null;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const submission = nextSubmission();
    if (submission === null) return;
    setSending(true);
    onBusy(true);
    setFailure(null);
    const result = await createSupportGrant(submission.input, submission.key, request).catch(() => ({ kind: "unavailable" }) as const);
    setSending(false);
    onBusy(false);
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
        in_effect: true,
      });
      return;
    }
    if (result.kind === "refused" && unconfirmed !== null) onUnconfirmed();
    setUnconfirmed(result.kind === "unavailable" ? submission : null);
    setFailure(result.kind === "unavailable"
      ? { field: null, message: UNAVAILABLE_MESSAGE }
      : { field: REFUSED_FIELDS.get(result.code) ?? null, message: result.message });
  }

  return (
    <form className="support-access-form" noValidate onSubmit={(event) => void submit(event)}>
      <p><strong>見せるもの：</strong>{SUPPORT_VIEW_EXPLANATION.shows[target.resourceType]}</p>
      <label htmlFor={`${fieldId}-operator`}>担当者コード</label>
      <p id={`${fieldId}-operator-note`} className="support-access__note">問い合わせへの返信に書かれています。{SUPPORT_VIEW_EXPLANATION.viewer}</p>
      <input
        id={`${fieldId}-operator`}
        ref={(element) => { fields.current.operator = element; }}
        type="text"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        {...described("operator")}
        value={operatorId}
        disabled={busy}
        onChange={(event) => { setOperatorId(event.target.value); edited(); }}
      />
      <label htmlFor={`${fieldId}-reason`}>相談の内容</label>
      <p id={`${fieldId}-reason-note`} className="support-access__note">担当者に見えます。子どもや保護者の名前は書かないでください。</p>
      <textarea
        id={`${fieldId}-reason`}
        ref={(element) => { fields.current.reason = element; }}
        maxLength={SUPPORT_GRANT_REASON_MAX_LENGTH}
        {...described("reason")}
        value={reason}
        disabled={busy}
        onChange={(event) => { setReason(event.target.value); edited(); }}
      />
      <label htmlFor={`${fieldId}-period`}>見られる期間</label>
      <p id={`${fieldId}-period-note`} className="support-access__note">いまから数えます。途中でも取り消せます。</p>
      <select
        id={`${fieldId}-period`}
        ref={(element) => { fields.current.period = element; }}
        {...described("period")}
        value={period.id}
        disabled={busy}
        onChange={(event) => {
          setPeriod(SUPPORT_GRANT_PERIODS.find((candidate) => candidate.id === event.target.value) ?? FIRST_PERIOD);
          edited();
        }}
      >
        {SUPPORT_GRANT_PERIODS.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.label}</option>)}
      </select>
      {failure === null ? null : <p id={`${fieldId}-failure`} className="form-message form-message--error" role="alert">{failure.message}</p>}
      <p className="support-access__note">許可したら、問い合わせのメールに返信して担当者に知らせてください。自動では伝わりません。</p>
      <div className="support-access__actions">
        <button type="submit" disabled={busy}>{sending ? "許可しています…" : "この内容で許可する"}</button>
        <button className="secondary-button" type="button" disabled={busy} onClick={cancel}>やめる</button>
      </div>
    </form>
  );
}
