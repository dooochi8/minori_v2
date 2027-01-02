import "../text-result/styles.css";

import {
  AI_KEY_PROVIDERS,
  OPS_MEMBERSHIP_ROLES,
  type OpsSupportGrant,
  type OpsSupportGrantList,
  type OpsSupportResource,
  type OpsSupportRun,
  type OpsSupportSettings,
  type ShownOpsSupportGrantList,
} from "@minori/contracts";
import { useRef, useState } from "react";

import { AI_KEY_PROVIDER_NAMES } from "../ai-keys/copy";
import { AiKeyStatusLabel } from "../ai-keys/status-label";
import { featureLabel } from "../ai-results/labels";
import { RunInputContent } from "../ai-results/run-input";
import { CopyLabel } from "../copy-label";
import { formatJstDateTime } from "../jst-time";
import { PassingStatus } from "../passing-status";
import { systemNow } from "../platform/system-now.js";
import { useFocusOnChange } from "../platform/use-focus-on-change.js";
import { useReloadableResource } from "../platform/use-reloadable-resource.js";
import { useScheduledTask } from "../platform/use-scheduled-task.js";
import { SkippedRowsNote } from "../skipped-rows-note";
import { ROLE_LABELS } from "../role-labels";
import { SUPPORT_RESOURCE_NAMES } from "../support-access/resource-names";
import { TextResultBody } from "../text-result/components";
import type { OpsReadResult, OpsRequest } from "./model";
import { fetchOpsSupportGrants, openOpsSupportResource, opsSupportImagePath } from "./support-access-model";

const DEADLINE_CHECK_MS = 30_000;
const UNAVAILABLE: OpsReadResult<never> = { kind: "unavailable" };

type Opened = Readonly<{ grant: OpsSupportGrant; resource: OpsSupportResource }>;
type OpenState =
  | Readonly<{ kind: "none" | "opening" }>
  | Readonly<{ kind: "message"; text: string }>
  | (Opened & { readonly kind: "opened" });

function OperatorCode({ operatorId }: { operatorId: string }) {
  const [status, setStatus] = useState<Readonly<{ kind: "idle" | "copied" | "failed" }>>({ kind: "idle" });
  async function copy() {
    setStatus({ kind: "idle" });
    try {
      await navigator.clipboard.writeText(operatorId);
      setStatus({ kind: "copied" });
    } catch {
      setStatus({ kind: "failed" });
    }
  }
  return (
    <div className="ops-operator-code">
      <p>あなたの担当者コード：<code>{operatorId}</code></p>
      <button type="button" className="secondary-button" onClick={() => void copy()}><CopyLabel copied={status.kind === "copied"}>担当者コードをコピー</CopyLabel></button>
      <p className="ops-note" role="status">
        {status.kind === "copied" ? <PassingStatus occurrence={status} passing>担当者コードをコピーしました。</PassingStatus> : null}
        {status.kind === "failed" ? "コピーできませんでした。コードを選択してコピーしてください。" : null}
      </p>
    </div>
  );
}

function RunContent({ run }: { run: OpsSupportRun }) {
  const [imageFailed, setImageFailed] = useState(false);
  return (
    <>
      <h4>入力内容</h4>
      <RunInputContent featureId={run.feature_id} input={run.input} />
      <h4>結果</h4>
      {run.result.kind === "text" ? <TextResultBody featureId={run.feature_id} content={run.result.content} /> : null}
      {run.result.kind === "image" && !imageFailed ? (
        <img
          className="ops-support-image"
          src={opsSupportImagePath(run.grant_id, run.resource_id)}
          alt={`${featureLabel(run.feature_id)}の結果の画像`}
          onError={() => setImageFailed(true)}
        />
      ) : null}
      {imageFailed ? <p className="form-message form-message--error" role="alert">画像を表示できません。許可が終わったか、画像の保存期間が過ぎた可能性があります。</p> : null}
    </>
  );
}

function SettingsContent({ settings }: { settings: OpsSupportSettings }) {
  const pending = settings.pending_retention;
  return (
    <dl className="profile-list">
      <div><dt>園の名前</dt><dd>{settings.organization_name}</dd></div>
      <div><dt>会話の保持期間</dt><dd>{settings.retention_days}日{pending === null ? "" : `（${formatJstDateTime(pending.effective_at)}に${pending.days}日へ変わる予約あり）`}</dd></div>
      <div><dt>知らせる額</dt><dd>{settings.warning_jpy.toLocaleString("ja-JP")}円</dd></div>
      <div><dt>止める額</dt><dd>{settings.stop_jpy.toLocaleString("ja-JP")}円</dd></div>
      {AI_KEY_PROVIDERS.map((provider) => (
        <div key={provider}><dt>{AI_KEY_PROVIDER_NAMES[provider]}のAPIキー</dt><dd><AiKeyStatusLabel status={settings.ai_keys[provider]} /></dd></div>
      ))}
      {OPS_MEMBERSHIP_ROLES.map((role) => (
        <div key={role}><dt>{ROLE_LABELS[role]}</dt><dd>{settings.active_members[role].toLocaleString("ja-JP")}人</dd></div>
      ))}
    </dl>
  );
}

function ResourceContent({ resource }: { resource: OpsSupportResource }) {
  switch (resource.resource_type) {
    case "ai_run":
      return <RunContent run={resource} />;
    case "shared_artifact":
      return <TextResultBody featureId={resource.feature_id} content={resource.content} />;
    case "organization_settings":
      return <SettingsContent settings={resource} />;
  }
}

function openedTitle({ grant, resource }: Opened): string {
  const name = `${grant.organization_name}：${SUPPORT_RESOURCE_NAMES[resource.resource_type]}`;
  return resource.resource_type === "organization_settings"
    ? name
    : `${name}（${featureLabel(resource.feature_id)}・${formatJstDateTime(resource.created_at)}）`;
}

function OpenedResource({ opened, now, onClose, onExpired }: {
  opened: Opened;
  now: () => number;
  onClose: () => void;
  onExpired: () => void;
}) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [checked, setChecked] = useState(0);
  const remainingMs = Math.max(0, Date.parse(opened.grant.expires_at) - now());
  useFocusOnChange(opened, () => titleRef.current);
  useScheduledTask(checked, Math.min(remainingMs, DEADLINE_CHECK_MS), () => {
    if (now() >= Date.parse(opened.grant.expires_at)) onExpired();
    else setChecked((count) => count + 1);
  });
  return (
    <section className="ops-message ops-support-resource" aria-labelledby="ops-support-opened-title">
      <h3 id="ops-support-opened-title" ref={titleRef} tabIndex={-1}>{openedTitle(opened)}</h3>
      <p className="ops-note">相談の内容：{opened.grant.reason}</p>
      <ResourceContent resource={opened.resource} />
      <button type="button" className="secondary-button" onClick={onClose}>閉じる</button>
    </section>
  );
}

function GrantsTable({ grants, busy, onOpen }: {
  grants: OpsSupportGrantList["grants"];
  busy: boolean;
  onOpen: (grant: OpsSupportGrant, resourceId: string) => void;
}) {
  return (
    <div className="ops-table-scroll">
      <table className="ops-table">
        <thead>
          <tr><th scope="col">園・許可した人</th><th scope="col">相談の内容</th><th scope="col">期限（日本時間）</th><th scope="col">見られるもの</th></tr>
        </thead>
        <tbody>
          {grants.map((grant) => (
            <tr key={grant.id}>
              <th scope="row" className="ops-garden">{grant.organization_name}<span className="ops-id">{grant.grantor_email}</span></th>
              <td className="ops-reason-cell">{grant.reason}</td>
              <td className="ops-number">{formatJstDateTime(grant.expires_at)}</td>
              <td>
                <ul className="ops-suspensions">
                  {grant.resource_ids.map((resourceId) => (
                    <li key={resourceId}>
                      {SUPPORT_RESOURCE_NAMES[grant.resource_type]}<span className="ops-id">{resourceId}</span>
                      <button
                        type="button"
                        className="secondary-button ops-support-open"
                        disabled={busy}
                        aria-label={`${grant.organization_name}：${SUPPORT_RESOURCE_NAMES[grant.resource_type]} ${resourceId} を開く`}
                        onClick={() => onOpen(grant, resourceId)}
                      >
                        開く
                      </button>
                    </li>
                  ))}
                </ul>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function GrantsNotes({ list: { grants, truncated, skipped_rows: malformed, skipped_grants: skipped } }: { list: ShownOpsSupportGrantList }) {
  return (
    <>
      {grants.length === 0 && malformed === 0 && skipped === 0 ? <p>いま見られるものはありません。</p> : null}
      {truncated ? <p className="ops-note" role="status">許可が多いため、期限の近い順に{grants.length}件だけ表示しています。</p> : null}
      {malformed === 0 ? null : <p className="ops-note" role="status">形式の違う許可が{malformed}件あり、表示していません。</p>}
      <SkippedRowsNote count={skipped} name="許可" />
    </>
  );
}

export function OpsSupportAccessSection({ operatorUserId, request, now = systemNow }: {
  operatorUserId: string;
  request?: OpsRequest;
  now?: () => number;
}) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const messageRef = useRef<HTMLParagraphElement>(null);
  const { state, reload } = useReloadableResource<OpsReadResult<ShownOpsSupportGrantList>>(
    `ops-support-access:${operatorUserId}`, (signal) => fetchOpsSupportGrants(operatorUserId, signal, request), () => UNAVAILABLE,
  );
  const [opened, setOpened] = useState<OpenState>({ kind: "none" });
  const [closedCount, setClosedCount] = useState(0);
  const opening = opened.kind === "opening";
  useFocusOnChange(closedCount, () => closedCount === 0 ? null : titleRef.current);
  useFocusOnChange(opened, () => opened.kind === "message" ? messageRef.current : null);

  function refetch() {
    reload();
    titleRef.current?.focus();
  }

  async function open(grant: OpsSupportGrant, resourceId: string) {
    setOpened({ kind: "opening" });
    const result = await openOpsSupportResource(grant, resourceId, request).catch(() => UNAVAILABLE);
    if (result.kind === "ready") {
      setOpened({ kind: "opened", grant, resource: result.value });
      return;
    }
    if (result.kind === "not_found") reload();
    setOpened({
      kind: "message",
      text: result.kind === "not_found"
        ? "開けませんでした。許可の期限が切れたか、取り消されたか、対象が削除されています。"
        : "開けませんでした。時間をおいて、もう一度操作してください。",
    });
  }

  return (
    <section className="ops-section" aria-labelledby="ops-support-title">
      <h2 id="ops-support-title" ref={titleRef} tabIndex={-1}>サポート閲覧</h2>
      <p className="ops-note">利用者があなたに許可したものだけを、期限の間だけ開けます。一覧を見た記録と、開くたびの記録が監査ログに残ります。問い合わせへの返信に、下の担当者コードを書いてください。</p>
      {state.kind === "loading" ? <p role="status" className="ops-note">読み込んでいます…</p> : null}
      {state.kind === "not_found" || state.kind === "unavailable" ? (
        <div role="alert">
          <p className="ops-note">許可の一覧を取得できません。</p>
          <button className="secondary-button" type="button" onClick={refetch}>もう一度取得する</button>
        </div>
      ) : null}
      {state.kind === "ready" ? (
        <>
          <OperatorCode operatorId={state.value.operator_id} />
          <GrantsNotes list={state.value} />
          <button className="secondary-button ops-support-open" type="button" disabled={opening} onClick={refetch}>許可の一覧を取り直す</button>
          {state.value.grants.length === 0 ? null : (
            <GrantsTable grants={state.value.grants} busy={opening} onOpen={(grant, resourceId) => void open(grant, resourceId)} />
          )}
        </>
      ) : null}
      {opening ? <p role="status" className="ops-note">開いています…</p> : null}
      {opened.kind === "message" ? <p ref={messageRef} tabIndex={-1} className="form-message form-message--error" role="alert">{opened.text}</p> : null}
      {opened.kind === "opened" ? (
        <OpenedResource
          key={`${opened.grant.id}:${opened.resource.resource_id}`}
          opened={opened}
          now={now}
          onClose={() => {
            setOpened({ kind: "none" });
            setClosedCount((count) => count + 1);
          }}
          onExpired={() => {
            setOpened({ kind: "message", text: "許可の期限が切れたため、内容を閉じました。" });
            reload();
          }}
        />
      ) : null}
    </section>
  );
}
