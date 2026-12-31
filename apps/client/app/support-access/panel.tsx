import type { SupportGrant, SupportResourceType } from "@minori/contracts";
import { useId, useRef, useState } from "react";

import { aiRunDetailPath } from "../ai-results/paths";
import { formatJstDateTime } from "../jst-time";
import { PassingStatus } from "../passing-status";
import { apiFetch } from "../platform/api-fetch.js";
import { useFocusOnChange } from "../platform/use-focus-on-change.js";
import { useReloadableResource } from "../platform/use-reloadable-resource.js";
import { ScreenLink } from "../screen-transition";
import { sharedArtifactPath } from "../shared-artifacts/paths";
import { SupportGrantForm } from "./grant-form";
import {
  fetchSupportGrants,
  grantsCovering,
  revokeSupportGrant,
  type SupportAccessRequest,
  type SupportAccessResult,
  type SupportGrantTarget,
} from "./model";
import "./styles.css";

const systemNow = () => Date.now();
const UNAVAILABLE: SupportAccessResult<never> = { kind: "unavailable" };

const RESOURCE_COPY: Readonly<Record<SupportResourceType, { readonly name: string; readonly shows: string }>> = {
  ai_run: { name: "AI結果", shows: "このAI結果の入力内容と、作られた文章または画像" },
  shared_artifact: { name: "園の共有", shows: "この共有の内容" },
  organization_settings: {
    name: "園の設定",
    shows: "園の名前、会話の保持期間、知らせる額と止める額、APIキーの状態（キーそのものは見せません）、役割ごとの人数",
  },
};

const RESOURCE_PATHS: Readonly<Record<SupportResourceType, ((resourceId: string, organizationId: string) => string) | null>> = {
  ai_run: aiRunDetailPath,
  shared_artifact: sharedArtifactPath,
  organization_settings: null,
};

type Notice = Readonly<{ kind: "done" | "error"; text: string }>;

function GrantedResources({ grant }: { readonly grant: SupportGrant }) {
  const pathFor = RESOURCE_PATHS[grant.resource_type];
  const { name } = RESOURCE_COPY[grant.resource_type];
  if (pathFor === null) return <strong>{name}</strong>;
  return grant.resource_ids.map((resourceId, index) => (
    <ScreenLink key={resourceId} className="support-access__resource" to={pathFor(resourceId, grant.organization_id)} transition="forward">
      {grant.resource_ids.length === 1 ? `${name}を開く` : `${name}（${index + 1}件目）を開く`}
    </ScreenLink>
  ));
}

function GrantRow({ grant, linked, busy, onRevoke }: {
  readonly grant: SupportGrant;
  readonly linked: boolean;
  readonly busy: boolean;
  readonly onRevoke: () => void;
}) {
  const until = formatJstDateTime(grant.expires_at);
  return (
    <li className="support-access__grant">
      <p><strong><time dateTime={grant.expires_at}>{until}</time>まで見せています</strong></p>
      {linked ? <p className="support-access__resources"><GrantedResources grant={grant} /></p> : null}
      <p className="support-access__reason">{grant.reason}</p>
      {grant.granted_by_viewer ? null : <p className="support-access__note">ほかの管理者が出した許可です。</p>}
      <button className="secondary-button" type="button" disabled={busy} aria-label={`${until}までの許可を取り消す`} onClick={onRevoke}>
        許可を取り消す
      </button>
    </li>
  );
}

function SupportAccess({ organizationId, target, listed, request, now }: {
  readonly organizationId: string;
  readonly target: SupportGrantTarget | null;
  readonly listed: "target" | "all";
  readonly request: SupportAccessRequest;
  readonly now: () => number;
}) {
  const { state, replace, reload } = useReloadableResource<SupportAccessResult<readonly SupportGrant[]>>(
    `support-access:${organizationId}`,
    (signal) => fetchSupportGrants(organizationId, signal, request),
    () => UNAVAILABLE,
  );
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [settledCount, setSettledCount] = useState(0);
  const statusRef = useRef<HTMLParagraphElement>(null);
  useFocusOnChange(settledCount, () => settledCount === 0 ? null : statusRef.current);

  const all = state.kind === "ready" ? state.value : [];
  const renderedAt = now();
  const current = all.filter((grant) => Date.parse(grant.expires_at) > renderedAt);
  const shown = listed === "all" || target === null ? current : grantsCovering(current, target);

  function settle(next: Notice) {
    setNotice(next);
    setSettledCount((count) => count + 1);
  }

  function granted(grant: SupportGrant) {
    setAsking(false);
    if (state.kind === "ready") replace({ kind: "ready", value: [grant, ...all.filter(({ id }) => id !== grant.id)] });
    else reload();
    settle({ kind: "done", text: `${formatJstDateTime(grant.expires_at)}まで、担当者が見られるようにしました。` });
  }

  async function revoke(grant: SupportGrant) {
    setBusy(true);
    setNotice(null);
    const result = await revokeSupportGrant(grant.id, request).catch(() => UNAVAILABLE);
    setBusy(false);
    if (result.kind === "ready") {
      replace({ kind: "ready", value: all.filter(({ id }) => id !== grant.id) });
      settle({ kind: "done", text: result.value.revoked ? "許可を取り消しました。担当者はもう見られません。" : "この許可は、すでに期限が切れていました。" });
      return;
    }
    if (result.kind === "refused" && result.code === "SUPPORT_GRANT_NOT_FOUND") reload();
    settle({ kind: "error", text: result.kind === "refused" ? result.message : "取り消せたか確認できませんでした。接続を確認して、もう一度取り消してください。" });
  }

  return (
    <div className="support-access">
      {state.kind === "loading" ? <p className="support-access__note" role="status">許可の状態を確認しています…</p> : null}
      {state.kind === "refused" || state.kind === "unavailable" ? (
        <div>
          <p className="form-message form-message--error" role="alert">
            {state.kind === "refused" ? state.message : "いま出している許可を確認できません。接続を確認して、もう一度お試しください。"}
          </p>
          <button className="secondary-button" type="button" onClick={reload}>許可の状態をもう一度取得する</button>
        </div>
      ) : null}
      {state.kind === "ready" && shown.length === 0 && listed === "all" ? <p className="support-access__note">いま出している許可はありません。</p> : null}
      {shown.length === 0 ? null : (
        <ul className="support-access__grants" aria-label="いま出している許可">
          {shown.map((grant) => (
            <GrantRow key={grant.id} grant={grant} linked={listed === "all"} busy={busy} onRevoke={() => void revoke(grant)} />
          ))}
        </ul>
      )}
      <p ref={statusRef} tabIndex={-1} className="support-access__status" data-kind={notice?.kind} role={notice?.kind === "error" ? "alert" : "status"}>
        {notice === null ? null : <PassingStatus occurrence={notice} passing={notice.kind === "done"}>{notice.text}</PassingStatus>}
      </p>
      {target === null ? null : asking ? (
        <SupportGrantForm
          organizationId={organizationId}
          target={target}
          shows={RESOURCE_COPY[target.resourceType].shows}
          request={request}
          now={now}
          onGranted={granted}
          onCancel={() => setAsking(false)}
        />
      ) : (
        <button className="secondary-button" type="button" onClick={() => { setAsking(true); setNotice(null); }}>
          {target.resourceType === "organization_settings" ? "園の設定をサポートに見せる" : "サポートに見せる"}
        </button>
      )}
    </div>
  );
}

const LIMITS_COPY = "期限が過ぎるか、許可を取り消すと、すぐに見られなくなります。担当者が開くたびに記録が残ります。";

export function SupportAccessPanel({ organizationId, target, request = apiFetch, now = systemNow }: {
  readonly organizationId: string;
  readonly target: SupportGrantTarget;
  readonly request?: SupportAccessRequest;
  readonly now?: () => number;
}) {
  const titleId = useId();
  return (
    <section className="support-access-panel" aria-labelledby={titleId}>
      <h2 id={titleId}>サポートへの相談</h2>
      <p>困ったことを問い合わせたとき、調査に必要な間だけ、minoriの担当者1人にこの内容を見せられます。{LIMITS_COPY}</p>
      <SupportAccess organizationId={organizationId} target={target} listed="target" request={request} now={now} />
    </section>
  );
}

export function SupportAccessSettingsCard({ organizationId, gardenName, managed, request = apiFetch, now = systemNow }: {
  readonly organizationId: string;
  readonly gardenName: string;
  readonly managed: boolean;
  readonly request?: SupportAccessRequest;
  readonly now?: () => number;
}) {
  const titleId = useId();
  return (
    <section className="settings-card" aria-labelledby={titleId}>
      <div>
        <h2 id={titleId}>サポートに見せている内容</h2>
        <p>{gardenName}で、minoriの担当者に見せる許可の一覧です。{LIMITS_COPY}</p>
        <p className="settings-note">AI結果{managed ? "と園の共有" : ""}は、それぞれの詳細の画面から許可できます。{managed ? "AI結果を許可できるのは、作った本人だけです。" : ""}</p>
        <SupportAccess
          organizationId={organizationId}
          target={managed ? { resourceType: "organization_settings", resourceId: organizationId } : null}
          listed="all"
          request={request}
          now={now}
        />
      </div>
    </section>
  );
}
