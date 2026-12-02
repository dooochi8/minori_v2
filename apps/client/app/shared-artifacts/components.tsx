import { useState } from "react";
import { Link } from "react-router";

import { AiResultMessage, featureLabel } from "../ai-results/components";
import { TextResultBody } from "../text-result/components";
import type { TextResultSection } from "../text-result/model";
import type { TextSnapshot } from "../text-generation/client";

import type { SharedArtifactError } from "./model";
import {
  formatSharedAt,
  sharedArtifactAuthorLabel,
  sharedArtifactCopyText,
  sharedArtifactSections,
  sharedArtifactTitle,
  sharedArtifactVisibilityLabel,
} from "./model";
import type { SharedArtifactRevokeError } from "./hooks";

export function sharedArtifactErrorTitle(reason: SharedArtifactError, subject: "list" | "detail"): string {
  switch (reason) {
    case "unauthorized": return "Sessionの有効期限が切れています";
    case "forbidden": return subject === "list" ? "この園の共有を表示する権限がありません" : "この共有を表示する権限がありません";
    case "not_found": return subject === "list" ? "この園の共有を表示する権限がありません" : "共有が見つからないか、表示する権限がありません";
    case "unavailable": return "園の共有に接続できません";
    case "invalid": return "園の共有を表示できません";
  }
}

export function sharedArtifactErrorHint(reason: SharedArtifactError, subject: "list" | "detail"): string {
  switch (reason) {
    case "unauthorized": return "再度ログインすると確認できます。";
    case "forbidden":
    case "not_found": return subject === "list" ? "現在所属している園の共有だけを表示できます。" : "解除されたか、公開範囲の外の共有です。一覧から選び直してください。";
    case "unavailable":
    case "invalid": return "接続を確認して、もう一度お試しください。";
  }
}

function sharedArtifactLink(snapshot: TextSnapshot): string {
  return `/shared/${encodeURIComponent(snapshot.id)}?organizationId=${encodeURIComponent(snapshot.organization_id)}`;
}

function SharedArtifactMeta({ snapshot }: { readonly snapshot: TextSnapshot }) {
  return (
    <span className="shared-artifacts-meta">
      <span className={`shared-artifacts-badge shared-artifacts-badge--${snapshot.visibility}`}>{sharedArtifactVisibilityLabel(snapshot.visibility)}</span>
      <span className={snapshot.author_display.kind === "active" ? undefined : "shared-artifacts-author--away"}>{sharedArtifactAuthorLabel(snapshot.author_display)}</span>
      {snapshot.viewer_is_author ? <span className="shared-artifacts-badge">自分の共有</span> : null}
    </span>
  );
}

export function SharedArtifactList({
  items,
  nextCursor,
  loadingMore,
  loadMoreError,
  onLoadMore,
}: {
  readonly items: readonly TextSnapshot[];
  readonly nextCursor: string | null;
  readonly loadingMore: boolean;
  readonly loadMoreError: SharedArtifactError | null;
  readonly onLoadMore: () => void;
}) {
  if (items.length === 0) {
    return <AiResultMessage title="まだ共有はありません">下書きエディタの「園内に共有」「管理者に共有」で共有すると、ここに表示されます。</AiResultMessage>;
  }
  return (
    <>
      <ul className="ai-results-history" aria-label="園の共有一覧">
        {items.map((snapshot) => (
          <li className="ai-results-history__item" key={snapshot.id}>
            <Link className="ai-results-history__link" to={sharedArtifactLink(snapshot)}>
              <span className="ai-results-history__icon" aria-hidden="true">✦</span>
              <span className="ai-results-history__body">
                <strong>{sharedArtifactTitle(snapshot) ?? featureLabel(snapshot.feature_id)}</strong>
                <span>{featureLabel(snapshot.feature_id)}</span>
                <SharedArtifactMeta snapshot={snapshot} />
              </span>
              <span className="ai-results-history__meta">
                <time dateTime={snapshot.created_at}>{formatSharedAt(snapshot.created_at)}</time>
                <span aria-hidden="true">→</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {loadMoreError !== null ? (
        <p className="shared-artifacts-inline-error" role="alert">続きを読み込めませんでした。{sharedArtifactErrorHint(loadMoreError, "list")}</p>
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

function CopyActions({ sections }: { readonly sections: readonly TextResultSection[] }) {
  const [status, setStatus] = useState<CopyStatus>({ kind: "idle" });
  async function copy(label: string, field?: string) {
    try {
      await navigator.clipboard.writeText(sharedArtifactCopyText(sections, field));
      setStatus({ kind: "copied", label });
    } catch {
      setStatus({ kind: "failed" });
    }
  }
  return (
    <div className="shared-artifacts-copy" role="group" aria-label="コピー">
      <div className="shared-artifacts-copy__buttons">
        {sections.length > 1 ? sections.map((section) => (
          <button className="secondary-button" type="button" key={section.field} onClick={() => { void copy(section.label, section.field); }}>
            {section.label}をコピー
          </button>
        )) : null}
        <button type="button" onClick={() => { void copy("すべての項目"); }}>すべてコピー</button>
      </div>
      <p className="shared-artifacts-copy__status" role="status">
        {status.kind === "copied" ? `${status.label}をコピーしました。` : status.kind === "failed" ? "コピーできませんでした。本文を選択してコピーしてください。" : ""}
      </p>
    </div>
  );
}

function revokeErrorMessage(reason: SharedArtifactRevokeError): string {
  switch (reason) {
    case "unauthorized": return "Sessionの有効期限が切れています。再度ログインしてください。";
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

export function SharedArtifactDetail({
  snapshot,
  revoking,
  revokeError,
  onRevoke,
}: {
  readonly snapshot: TextSnapshot;
  readonly revoking: boolean;
  readonly revokeError: SharedArtifactRevokeError | null;
  readonly onRevoke: () => void;
}) {
  const sections = sharedArtifactSections(snapshot);
  return (
    <>
      <header className="ai-results-detail__heading">
        <Link className="ai-results-back" to="/shared">← 園の共有へ戻る</Link>
        <p className="eyebrow">SHARED IN GARDEN</p>
        <h1>{featureLabel(snapshot.feature_id)}</h1>
        <p className="ai-results-detail__status">
          <SharedArtifactMeta snapshot={snapshot} />
        </p>
        <p className="shared-artifacts-detail__date">
          共有日時 <time dateTime={snapshot.created_at}>{formatSharedAt(snapshot.created_at)}</time>
        </p>
      </header>
      <section className="ai-results-content" aria-labelledby="shared-artifact-content-title">
        <div className="ai-results-content__heading">
          <p className="step-label">SHARED COPY</p>
          <h2 id="shared-artifact-content-title">共有された内容</h2>
        </div>
        {snapshot.content !== null ? <TextResultBody featureId={snapshot.feature_id} content={snapshot.content} /> : null}
        {sections !== null ? <CopyActions sections={sections} /> : null}
      </section>
      {snapshot.viewer_is_author ? <RevokeControl revoking={revoking} revokeError={revokeError} onRevoke={onRevoke} /> : null}
    </>
  );
}
