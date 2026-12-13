import {
  JAPANESE_PREFECTURES,
  ORGANIZATION_APPLICATION_EMAIL_MAX_LENGTH,
  ORGANIZATION_APPLICATION_INPUT_MESSAGES,
  ORGANIZATION_APPLICATION_NAME_MAX_LENGTH,
  ORGANIZATION_APPLICATION_ROLE_MAX_LENGTH,
  validateOrganizationApplicationInput,
  type OrganizationApplication,
} from "@minori/contracts";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";

import { formatJstDateTime } from "../jst-time";
import { useReloadableResource } from "../platform/use-reloadable-resource.js";
import {
  APPLICATION_STATUS_LABELS,
  fetchMyApplications,
  hasPendingApplication,
  submitApplication,
  type MyApplicationsResult,
  type SubmitApplicationResult,
} from "./model";

const SUBMIT_UNAVAILABLE: SubmitApplicationResult = { kind: "unavailable" };
const LOAD_UNAVAILABLE: MyApplicationsResult = { kind: "unavailable" };
const STALE_REFUSAL_CODES: ReadonlySet<string> = new Set([
  "ORGANIZATION_APPLICATION_PENDING",
  "ORGANIZATION_APPLICATIONS_CLOSED",
]);

type Draft = Readonly<{
  organization_name: string;
  prefecture: string;
  applicant_role: string;
  contact_email: string;
}>;

const EMPTY_DRAFT: Draft = { organization_name: "", prefecture: "", applicant_role: "", contact_email: "" };

function useMyApplications(identityKey: string) {
  return useReloadableResource(identityKey, fetchMyApplications, () => LOAD_UNAVAILABLE);
}

function ApplicationList({ applications }: { applications: readonly OrganizationApplication[] }) {
  if (applications.length === 0) return null;
  return (
    <section className="garden-application__history" aria-labelledby="garden-application-history-title">
      <h2 id="garden-application-history-title">これまでの申請</h2>
      <ul>
        {applications.map((application) => (
          <li key={application.id} className="garden-application__item">
            <p>
              <strong>{application.organization_name}</strong>
              <span className={`garden-application__status garden-application__status--${application.status}`}>
                {APPLICATION_STATUS_LABELS[application.status]}
              </span>
            </p>
            <p className="garden-application__meta">
              {application.prefecture}・申請日 {formatJstDateTime(application.created_at)}
            </p>
            {application.status === "pending" ? <p>運営が確認しています。結果はこの画面で確認できます。</p> : null}
            {application.status === "approved" ? <p>園ができました。<Link className="text-link" to="/">ホームから園を選んで使い始められます。</Link></p> : null}
            {application.status === "rejected" ? (
              <p>却下の理由：<span className="garden-application__reason">{application.rejection_reason}</span></p>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ApplicationForm({ onSubmitted, onUnauthorized, onStale }: {
  onSubmitted: (application: OrganizationApplication) => void;
  onUnauthorized: () => void;
  onStale: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  const update = (field: keyof Draft) => (value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
    setError(null);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const validation = validateOrganizationApplicationInput({
      organization_name: draft.organization_name.trim(),
      prefecture: draft.prefecture,
      applicant_role: draft.applicant_role.trim(),
      contact_email: draft.contact_email.trim(),
    });
    if (!validation.ok) {
      setError(ORGANIZATION_APPLICATION_INPUT_MESSAGES[validation.reason]);
      return;
    }
    setSubmitting(true);
    setError(null);
    void submitApplication(validation.value, idempotencyKey).catch(() => SUBMIT_UNAVAILABLE).then((result) => {
      setSubmitting(false);
      if (result.kind === "submitted") {
        setIdempotencyKey(crypto.randomUUID());
        onSubmitted(result.application);
      } else if (result.kind === "unauthorized") {
        onUnauthorized();
      } else if (result.kind === "refused" && STALE_REFUSAL_CODES.has(result.code)) {
        onStale();
      } else if (result.kind === "refused") {
        setError(result.message);
      } else {
        setError("申請を送れませんでした。時間をおいて、もう一度送ってください。");
      }
    });
  };

  return (
    <form className="garden-application__form" onSubmit={submit} noValidate>
      <label htmlFor="garden-application-name">園名</label>
      <input
        id="garden-application-name"
        type="text"
        autoComplete="organization"
        maxLength={ORGANIZATION_APPLICATION_NAME_MAX_LENGTH}
        value={draft.organization_name}
        onChange={(event) => update("organization_name")(event.target.value)}
        placeholder="例：ひまわり保育園"
        disabled={submitting}
        required
      />
      <label htmlFor="garden-application-prefecture">都道府県</label>
      <select
        id="garden-application-prefecture"
        value={draft.prefecture}
        onChange={(event) => update("prefecture")(event.target.value)}
        disabled={submitting}
        required
      >
        <option value="">選んでください</option>
        {JAPANESE_PREFECTURES.map((name) => <option key={name} value={name}>{name}</option>)}
      </select>
      <label htmlFor="garden-application-role">あなたの役職</label>
      <input
        id="garden-application-role"
        type="text"
        autoComplete="organization-title"
        maxLength={ORGANIZATION_APPLICATION_ROLE_MAX_LENGTH}
        value={draft.applicant_role}
        onChange={(event) => update("applicant_role")(event.target.value)}
        placeholder="例：園長、主任"
        disabled={submitting}
        required
      />
      <label htmlFor="garden-application-email">連絡先のメールアドレス</label>
      <input
        id="garden-application-email"
        type="email"
        autoComplete="email"
        maxLength={ORGANIZATION_APPLICATION_EMAIL_MAX_LENGTH}
        value={draft.contact_email}
        onChange={(event) => update("contact_email")(event.target.value)}
        placeholder="you@example.com"
        disabled={submitting}
        required
      />
      <p className="garden-application__note">住所・電話番号・在籍の証明書は不要です。運営が内容を確認し、承認するとあなたが管理者の園ができます。</p>
      {error !== null ? <p className="form-message form-message--error" role="alert">{error}</p> : null}
      <button type="submit" disabled={submitting}>{submitting ? "送っています…" : "申請する"}</button>
    </form>
  );
}

export function GardenApplicationPanel({ identityKey, onUnauthorized }: { identityKey: string; onUnauthorized: () => void }) {
  const applications = useMyApplications(identityKey);
  const { state } = applications;
  if (state.kind === "loading") return <p role="status" className="garden-application__note">申請の状況を確認しています…</p>;
  if (state.kind === "unauthorized") {
    return <p className="form-message form-message--error" role="alert">ログインの有効期限が切れました。ログインし直してください。</p>;
  }
  if (state.kind === "unavailable") {
    return (
      <div role="alert">
        <p className="form-message form-message--error">申請の状況を取得できません。</p>
        <button className="secondary-button" type="button" onClick={applications.reload}>もう一度取得する</button>
      </div>
    );
  }
  const { value } = state;
  const pending = hasPendingApplication(value);
  return (
    <>
      {!value.accepting && !pending ? (
        <p className="garden-application__note" role="status">現在は招待制のため、園の新設申請を受け付けていません。招待メールから園に参加してください。</p>
      ) : null}
      {value.accepting && !pending ? (
        <ApplicationForm
          onSubmitted={(application) => applications.replace({
            kind: "ready",
            value: { ...value, applications: [application, ...value.applications] },
          })}
          onUnauthorized={onUnauthorized}
          onStale={applications.reload}
        />
      ) : null}
      <ApplicationList applications={value.applications} />
    </>
  );
}

export function GardenApplicationEntry({ identityKey }: { identityKey: string }) {
  const { state } = useMyApplications(identityKey);
  if (state.kind !== "ready") return null;
  if (!state.value.accepting && state.value.applications.length === 0) return null;
  return <p><Link className="text-link" to="/garden-application">自分の園を作るには、園の新設を申請できます</Link></p>;
}
