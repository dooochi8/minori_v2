import { useState, type ReactNode } from "react";
import { ScreenLink } from "../screen-transition";
import type { ActiveTextShare, TextResultSection } from "@minori/contracts";

import { AiResultMessage, CHOOSE_AI_APP_ACTION } from "../ai-results/components";
import { featureLabel } from "../ai-results/labels";
import { ArrivingItem, ArrivingList } from "../arriving-rows";
import { TERMS_CONSENT_REQUIRED_COPY, TERMS_CONSENT_REQUIRED_MESSAGE } from "../consent/required-copy.js";
import { TextResultBody, TextResultSections } from "../text-result/components";
import { LineIcon, featureIconName } from "../line-icon";
import { SkippedRowsNote } from "../skipped-rows-note";

import {
  formatSharedAt,
  sharedArtifactAuthorLabel,
  sharedArtifactCopies,
  sharedArtifactTitle,
  sharedArtifactView,
  sharedArtifactVisibilityLabel,
  type SharedArtifactError,
  type SharedArtifactRevokeError,
} from "./model";
import { sharedArtifactPath } from "./paths";
import { BackLink } from "../back-link";
import { CopyLabel } from "../copy-label";
import { PassingStatus } from "../passing-status";

type SharedArtifactSubject = "list" | "detail";

const UNREACHABLE_COPY = { title: "園の共有に接続できません", hint: "接続を確認して、もう一度お試しください。" };
const UNREADABLE_COPY = { title: "園の共有を表示できません", hint: "接続を確認して、もう一度お試しください。" };
const EXPIRED_COPY = { title: "ログインの有効期限が切れています", hint: "再度ログインすると確認できます。" };
const LIST_DENIED_COPY = { title: "この園の共有を表示する権限がありません", hint: "現在所属している園の共有だけを表示できます。" };

const ERROR_COPY: { readonly [Subject in SharedArtifactSubject]: { readonly [Reason in SharedArtifactError]: { readonly title: string; readonly hint: string } } } = {
  list: { unauthorized: EXPIRED_COPY, consent_required: TERMS_CONSENT_REQUIRED_COPY, forbidden: LIST_DENIED_COPY, not_found: LIST_DENIED_COPY, unavailable: UNREACHABLE_COPY, invalid: UNREADABLE_COPY },
  detail: {
    unauthorized: EXPIRED_COPY,
    consent_required: TERMS_CONSENT_REQUIRED_COPY,
    forbidden: { title: "この共有を表示する権限がありません", hint: "解除されたか、公開範囲の外の共有です。一覧から選び直してください。" },
    not_found: { title: "共有が見つからないか、表示する権限がありません", hint: "解除されたか、公開範囲の外の共有です。一覧から選び直してください。" },
    unavailable: UNREACHABLE_COPY,
    invalid: UNREADABLE_COPY,
  },
};

export function sharedArtifactErrorCopy(reason: SharedArtifactError, subject: SharedArtifactSubject) {
  return ERROR_COPY[subject][reason];
}

const VISIBILITY_TONES: Readonly<Record<ActiveTextShare["visibility"], "warn" | undefined>> = {
  organization: undefined,
  administrators: "warn",
};

function SharedArtifactMeta({ share }: { readonly share: ActiveTextShare }) {
  return (
    <span className="shared-artifacts-meta">
      <span className="chip" data-tone={VISIBILITY_TONES[share.visibility]}>{sharedArtifactVisibilityLabel(share.visibility)}</span>
      <span className={share.author_display.kind === "active" ? undefined : "shared-artifacts-author--away"}>{sharedArtifactAuthorLabel(share.author_display)}</span>
      {share.viewer_is_author ? <span className="chip" data-tone="muted">自分の共有</span> : null}
    </span>
  );
}

function SharedArtifactRow({ share }: { readonly share: ActiveTextShare }) {
  return (
    <ArrivingItem itemKey={share.id} className="ai-results-history__item">
      <ScreenLink className="ai-results-history__link" to={sharedArtifactPath(share.id, share.organization_id)} transition="forward">
        <span className="ai-results-history__icon" data-ai-app={share.feature_id}><LineIcon name={featureIconName(share.feature_id)} /></span>
        <span className="ai-results-history__body">
          <strong>{sharedArtifactTitle(sharedArtifactView(share)) ?? featureLabel(share.feature_id)}</strong>
          <span>{featureLabel(share.feature_id)}</span>
          <SharedArtifactMeta share={share} />
        </span>
        <span className="ai-results-history__meta">
          <time dateTime={share.created_at}>{formatSharedAt(share.created_at)}</time>
          <span aria-hidden="true">→</span>
        </span>
      </ScreenLink>
    </ArrivingItem>
  );
}

export function SharedArtifactList({
  items,
  skipped,
  nextCursor,
  loadingMore,
  loadMoreError,
  onLoadMore,
}: {
  readonly items: readonly ActiveTextShare[];
  readonly skipped: number;
  readonly nextCursor: string | null;
  readonly loadingMore: boolean;
  readonly loadMoreError: SharedArtifactError | null;
  readonly onLoadMore: () => void;
}) {
  if (items.length === 0 && skipped === 0) {
    return <AiResultMessage title="まだ共有はありません" tone="empty" action={CHOOSE_AI_APP_ACTION}>メール返信・製作レシピ・指導要録の下書きエディタで「園内に共有」「管理者に共有」を押すと、ここに表示されます。</AiResultMessage>;
  }
  return (
    <>
      {items.length === 0 ? null : (
        <ArrivingList loadedKeys={items.map((share) => share.id)} className="ai-results-history" label="園の共有一覧">
          {items.map((share) => <SharedArtifactRow share={share} key={share.id} />)}
        </ArrivingList>
      )}
      <SkippedRowsNote count={skipped} name="共有" />
      {loadMoreError !== null ? (
        <p className="shared-artifacts-inline-error" role="alert">続きを読み込めませんでした。{sharedArtifactErrorCopy(loadMoreError, "list").hint}</p>
      ) : null}
      {nextCursor !== null ? (
        <button className="ai-results-more" type="button" onClick={onLoadMore} disabled={loadingMore}>
          {loadingMore ? "読み込んでいます…" : "さらに読み込む"}
        </button>
      ) : null}
    </>
  );
}

type CopyStatus = Readonly<{ kind: "idle" }> | Readonly<{ kind: "copied"; label: string }> | Readonly<{ kind: "failed" }>;

function CopyActions({ featureId, sections }: { readonly featureId: string; readonly sections: readonly TextResultSection[] }) {
  const { whole, fields } = sharedArtifactCopies(featureId, sections);
  const wholeLabel = whole.everyField ? "すべての項目" : featureLabel(featureId);
  const [status, setStatus] = useState<CopyStatus>({ kind: "idle" });
  async function copy(label: string, text: string) {
    setStatus({ kind: "idle" });
    try {
      await navigator.clipboard.writeText(text);
      setStatus({ kind: "copied", label });
    } catch {
      setStatus({ kind: "failed" });
    }
  }
  const copiedLabel = status.kind === "copied" ? status.label : null;
  return (
    <div className="shared-artifacts-copy" role="group" aria-label="コピー">
      <div className="shared-artifacts-copy__buttons">
        {fields.map(({ field, label, text }) => (
          <button className="secondary-button" type="button" key={field} onClick={() => { void copy(label, text); }}>
            <CopyLabel copied={copiedLabel === label}>{label}をコピー</CopyLabel>
          </button>
        ))}
        <button type="button" onClick={() => { void copy(wholeLabel, whole.text); }}><CopyLabel copied={copiedLabel === wholeLabel}>{whole.everyField ? "すべてコピー" : `${wholeLabel}をコピー`}</CopyLabel></button>
      </div>
      <p className="shared-artifacts-copy__status" role="status">
        {status.kind === "copied" ? <PassingStatus occurrence={status} passing>{`${status.label}をコピーしました。`}</PassingStatus> : status.kind === "failed" ? "コピーできませんでした。本文を選択してコピーしてください。" : ""}
      </p>
    </div>
  );
}

function revokeErrorMessage(reason: SharedArtifactRevokeError): string {
  switch (reason) {
    case "unauthorized": return "ログインの有効期限が切れています。再度ログインしてください。";
    case "consent_required": return TERMS_CONSENT_REQUIRED_MESSAGE;
    case "forbidden":
    case "not_found": return "この共有は解除できません。すでに解除されたか、解除の権限がありません。";
    case "conflict":
    case "unknown": return "解除できたか確認できませんでした。一覧を開き直して状態を確認してください。";
    case "unavailable":
    case "invalid": return "解除できませんでした。接続を確認して、もう一度お試しください。";
  }
}

function RevokeControl({
  revoking,
  revokeError,
  onRevoke,
}: {
  readonly revoking: boolean;
  readonly revokeError: SharedArtifactRevokeError | null;
  readonly onRevoke: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  return (
    <section className="shared-artifacts-revoke" aria-labelledby="shared-artifact-revoke-title">
      <h2 id="shared-artifact-revoke-title">共有の解除</h2>
      <p>解除すると、園の職員はこの共有を見られなくなります。下書きは残ります。</p>
      {revokeError !== null ? <p className="shared-artifacts-inline-error" role="alert">{revokeErrorMessage(revokeError)}</p> : null}
      {confirming ? (
        <div className="shared-artifacts-revoke__actions">
          <button className="danger-button" type="button" onClick={onRevoke} disabled={revoking}>{revoking ? "解除しています…" : "解除する"}</button>
          <button className="secondary-button" type="button" onClick={() => setConfirming(false)} disabled={revoking}>やめる</button>
        </div>
      ) : (
        <div className="shared-artifacts-revoke__actions">
          <button className="secondary-button" type="button" onClick={() => setConfirming(true)}>共有を解除</button>
        </div>
      )}
    </section>
  );
}

export function SharedArtifactHeading({
  title,
  children,
}: {
  readonly title: string;
  readonly children?: ReactNode;
}) {
  return (
    <header className="ai-results-detail__heading">
      <BackLink destination="園の共有" />
      <h1>{title}</h1>
      {children}
    </header>
  );
}

export function SharedArtifactDetail({
  share,
  revoking,
  revokeError,
  onRevoke,
}: {
  readonly share: ActiveTextShare;
  readonly revoking: boolean;
  readonly revokeError: SharedArtifactRevokeError | null;
  readonly onRevoke: () => void;
}) {
  const view = sharedArtifactView(share);
  return (
    <>
      <SharedArtifactHeading title={featureLabel(share.feature_id)}>
        <div className="ai-results-detail__status">
          <SharedArtifactMeta share={share} />
        </div>
        <p className="shared-artifacts-detail__date">
          共有日時 <time dateTime={share.created_at}>{formatSharedAt(share.created_at)}</time>
        </p>
      </SharedArtifactHeading>
      <section className="ai-results-content" aria-labelledby="shared-artifact-content-title">
        <div className="ai-results-content__heading">
          <h2 id="shared-artifact-content-title">共有された内容</h2>
        </div>
        {view.kind === "sections" ? (
          <>
            <TextResultSections sections={view.sections} />
            <CopyActions featureId={share.feature_id} sections={view.sections} />
          </>
        ) : <TextResultBody featureId={share.feature_id} content={share.content} />}
      </section>
      {share.viewer_is_author ? <RevokeControl revoking={revoking} revokeError={revokeError} onRevoke={onRevoke} /> : null}
    </>
  );
}
