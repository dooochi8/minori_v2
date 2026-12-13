import {
  JAPANESE_PREFECTURES,
  ORGANIZATION_APPLICATION_NAME_MAX_LENGTH,
  ORGANIZATION_APPLICATION_ROLE_MAX_LENGTH,
  ORGANIZATION_APPLICATION_EMAIL_MAX_LENGTH,
  validateOrganizationApplicationInput,
  type MyOrganizationApplications,
  type OrganizationApplication,
} from "@minori/contracts";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";

import { formatOpsTimestamp } from "../ops/model";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import {
  APPLICATION_STATUS_LABELS,
  fetchMyApplications,
  hasPendingApplication,
  submitApplication,
  type MyApplicationsResult,
  type SubmitApplicationResult,
} from "./model";

const SUBMIT_UNAVAILABLE: SubmitApplicationResult = { kind: "unavailable" };

const FIELD_MESSAGES = {
  invalid_shape: "入力内容を確認してください。",
  invalid_organization_name: "園名を256文字以内で入力してください。",
  invalid_prefecture: "都道府県を選んでください。",
  invalid_applicant_role: "申請者の役職を40文字以内で入力してください。",
  invalid_contact_email: "連絡先のメールアドレスを確認してください。",
} as const;

type LoadState = MyApplicationsResult | Readonly<{ kind: "loading" }>;

function useMyApplications(identityKey: string) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  useKeyedSubscription(`${identityKey}:${attempt}`, (signal) => {
    void fetchMyApplications(signal).then((result) => {
      if (!signal.aborted) setState(result);
    }).catch(() => {
      if (!signal.aborted) setState({ kind: "unavailable" });
    });
  });
  return {
    state,
    replace: (value: MyOrganizationApplications) => setState({ kind: "ready", value }),
    reload: () => {
      setState({ kind: "loading" });
      setAttempt((value) => value + 1);
    },
  };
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
              {application.prefecture}・申請日 {formatOpsTimestamp(application.created_at)}
            </p>
            {application.status === "pending" ? <p>運営が確認しています。結果はこの画面で確認できます。</p> : null}
            {application.status === "approved" ? <p>園ができました。<Link className="text-link" to="/">ホームから園を選んで使い始められます。</Link></p> : null}
            {application.status === "rejected" ? <p>却下の理由：{application.rejection_reason}</p> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ApplicationForm({ onSubmitted, onUnauthorized }: {
  onSubmitted: (application: OrganizationApplication) => void;
  onUnauthorized: () => void;
}) {
  const [organizationName, setOrganizationName] = useState("");
  const [prefecture, setPrefecture] = useState("");
  const [applicantRole, setApplicantRole] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const validation = validateOrganizationApplicationInput({
      organization_name: organizationName.trim(),
      prefecture,
      applicant_role: applicantRole.trim(),
      contact_email: contactEmail.trim(),
    });
    if (!validation.ok) {
      setError(FIELD_MESSAGES[validation.reason]);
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
      } else if (result.kind === "rejected") {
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
        value={organizationName}
        onChange={(event) => { setOrganizationName(event.target.value); setError(null); }}
        placeholder="例：ひまわり保育園"
        disabled={submitting}
        required
      />
      <label htmlFor="garden-application-prefecture">都道府県</label>
      <select
        id="garden-application-prefecture"
        value={prefecture}
        onChange={(event) => { setPrefecture(event.target.value); setError(null); }}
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
        value={applicantRole}
        onChange={(event) => { setApplicantRole(event.target.value); setError(null); }}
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
        value={contactEmail}
        onChange={(event) => { setContactEmail(event.target.value); setError(null); }}
        placeholder="you@example.com"
        disabled={submitting}
        required
      />
      <p className="garden-application__note">住所・電話番号・在籍の証明書は不要です。運営が内容を確認し、承認するとあなたが管理者（owner）の園ができます。</p>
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
          onSubmitted={(application) => applications.replace({ ...value, applications: [application, ...value.applications] })}
          onUnauthorized={onUnauthorized}
        />
      ) : null}
      <ApplicationList applications={value.applications} />
    </>
  );
}

export function GardenApplicationEntry({ identityKey }: { identityKey: string }) {
  const [visible, setVisible] = useState(false);
  useKeyedSubscription(identityKey, (signal) => {
    void fetchMyApplications(signal).then((result) => {
      if (!signal.aborted) setVisible(result.kind === "ready" && (result.value.accepting || result.value.applications.length > 0));
    }).catch(() => undefined);
  });
  if (!visible) return null;
  return <p><Link className="text-link" to="/garden-application">自分の園を作るには、園の新設を申請できます</Link></p>;
}
