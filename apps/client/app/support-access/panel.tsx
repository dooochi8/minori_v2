import { SUPPORT_VIEW_EXPLANATION, type SupportGrant, type SupportResourceType } from "@minori/contracts";
import { useId, useRef, useState } from "react";

import { aiRunDetailPath } from "../ai-results/paths";
import { formatJstDateTime } from "../jst-time";
import { PassingStatus } from "../passing-status";
import { apiFetch, type ApiFetch } from "../platform/api-fetch.js";
import { isInsideNativeApp } from "../platform/native-app.js";
import { systemNow } from "../platform/system-now.js";
import { useFocusOnChange } from "../platform/use-focus-on-change.js";
import { useReloadableResource } from "../platform/use-reloadable-resource.js";
import { useScheduledTask } from "../platform/use-scheduled-task.js";
import { ScreenLink } from "../screen-transition";
import { sharedArtifactPath } from "../shared-artifacts/paths";
import { SupportGrantForm } from "./grant-form";
import { fetchSupportGrants, grantsCovering, revokeSupportGrant, type SupportAccessResult, type SupportGrantTarget } from "./model";
import { SUPPORT_RESOURCE_NAMES } from "./resource-names";
import "./styles.css";

const UNAVAILABLE: SupportAccessResult<never> = { kind: "unavailable" };

const RESOURCE_PATHS: Readonly<Record<SupportResourceType, ((resourceId: string, organizationId: string) => string) | null>> = {
  ai_run: aiRunDetailPath,
  shared_artifact: sharedArtifactPath,
  organization_settings: null,
};

type Notice = Readonly<{ kind: "done" | "note" | "error"; text: string }>;

function GrantedResources({ grant }: { readonly grant: SupportGrant }) {
  const pathFor = RESOURCE_PATHS[grant.resource_type];
  const name = SUPPORT_RESOURCE_NAMES[grant.resource_type];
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
      {grant.in_effect
        ? <p><strong><time dateTime={grant.expires_at}>{until}</time>まで見せています</strong></p>
        : <p><strong>いまは担当者に見えません</strong>（見せる内容、許可した人の所属や役割、担当者のどれかが変わったため）。許可の期限は<time dateTime={grant.expires_at}>{until}</time>です。</p>}
      {linked ? <p className="support-access__resources"><GrantedResources grant={grant} /></p> : null}
      <p className="support-access__reason">{grant.reason}</p>
      {grant.granted_by_viewer ? null : <p className="support-access__note">ほかの管理者が出した許可です。</p>}
      <button className="secondary-button" type="button" disabled={busy} aria-label={`${SUPPORT_RESOURCE_NAMES[grant.resource_type]}の${until}までの許可を取り消す`} onClick={onRevoke}>
        許可を取り消す
      </button>
    </li>
  );
}

function useCurrentGrants(organizationId: string, request: ApiFetch, now: () => number) {
  const { state, replace, reload } = useReloadableResource<SupportAccessResult<readonly SupportGrant[]>>(
    `support-access:${organizationId}`,
    (signal) => fetchSupportGrants(organizationId, signal, request),
    () => UNAVAILABLE,
  );
  const [, setExpiredCount] = useState(0);
  const renderedAt = now();
  const current = (state.kind === "ready" ? state.value : []).filter((grant) => Date.parse(grant.expires_at) > renderedAt);
  const nextExpiry = current.map((grant) => grant.expires_at).sort()[0] ?? null;
  useScheduledTask(nextExpiry, nextExpiry === null ? 0 : Date.parse(nextExpiry) - renderedAt, () => setExpiredCount((count) => count + 1));
  return { state, current, replace, reload };
}

function SupportAccess({ organizationId, covering, asks, request, now }: {
  readonly organizationId: string;
  readonly covering: SupportGrantTarget | null;
  readonly asks: SupportGrantTarget | null;
  readonly request: ApiFetch;
  readonly now: () => number;
}) {
  const { state, current, replace, reload } = useCurrentGrants(organizationId, request, now);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [settledCount, setSettledCount] = useState(0);
  const [cancelledCount, setCancelledCount] = useState(0);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const askRef = useRef<HTMLButtonElement>(null);
  useFocusOnChange(settledCount, () => settledCount === 0 ? null : statusRef.current);
  useFocusOnChange(cancelledCount, () => cancelledCount === 0 ? null : askRef.current);

  const shown = covering === null ? current : grantsCovering(current, covering);

  function settle(next: Notice) {
    setNotice(next);
    setSettledCount((count) => count + 1);
  }

  function granted(grant: SupportGrant) {
    setAsking(false);
    if (state.kind === "ready") replace({ kind: "ready", value: [grant, ...current.filter(({ id }) => id !== grant.id)] });
    else reload();
    settle({ kind: "done", text: `${formatJstDateTime(grant.expires_at)}まで、担当者が見られるようにしました。` });
  }

  function reloadUnconfirmed() {
    reload();
    setNotice({ kind: "note", text: "許可が出ている可能性があるため、一覧を取得し直しました。要らない許可があれば取り消してください。" });
  }

  async function revoke(grant: SupportGrant) {
    setBusy(true);
    setNotice(null);
    const result = await revokeSupportGrant(grant.id, request).catch(() => UNAVAILABLE);
    setBusy(false);
    if (result.kind === "ready") {
      replace({ kind: "ready", value: current.filter(({ id }) => id !== grant.id) });
      settle({ kind: "done", text: result.value.revoked ? "許可を取り消しました。担当者は、これから新しく開くことはできません。" : "この許可は、すでに期限が切れていました。" });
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
      {state.kind === "ready" && shown.length === 0 && covering === null ? <p className="support-access__note">いま出している許可はありません。</p> : null}
      {shown.length === 0 ? null : (
        <ul className="support-access__grants" aria-label="いま出している許可">
          {shown.map((grant) => (
            <GrantRow key={grant.id} grant={grant} linked={covering === null} busy={busy} onRevoke={() => void revoke(grant)} />
          ))}
        </ul>
      )}
      <p ref={statusRef} tabIndex={-1} className="support-access__status" data-kind={notice?.kind} role={notice?.kind === "error" ? "alert" : "status"}>
        {notice === null ? null : <PassingStatus occurrence={notice} passing={notice.kind === "done"}>{notice.text}</PassingStatus>}
      </p>
      {asks === null ? null : asking ? (
        <SupportGrantForm
          organizationId={organizationId}
          target={asks}
          busy={busy}
          request={request}
          now={now}
          onBusy={setBusy}
          onGranted={granted}
          onUnconfirmed={reloadUnconfirmed}
          onCancel={() => { setAsking(false); setCancelledCount((count) => count + 1); }}
        />
      ) : (
        <button ref={askRef} className="secondary-button" type="button" disabled={busy} onClick={() => { setAsking(true); setNotice(null); }}>
          {asks.resourceType === "organization_settings" ? "園の設定をサポートに見せる" : "サポートに見せる"}
        </button>
      )}
    </div>
  );
}

function SupportAccessOnWeb(props: Parameters<typeof SupportAccess>[0]) {
  return isInsideNativeApp()
    ? <p className="support-access__note">許可を出すことと取り消すことは、ブラウザで開いたminoriでできます。</p>
    : <SupportAccess {...props} />;
}

export function SupportAccessPanel({ organizationId, target, request = apiFetch, now = systemNow }: {
  readonly organizationId: string;
  readonly target: SupportGrantTarget;
  readonly request?: ApiFetch;
  readonly now?: () => number;
}) {
  const titleId = useId();
  return (
    <section className="support-access-panel" aria-labelledby={titleId}>
      <h2 id={titleId}>サポートの閲覧許可</h2>
      <p>問い合わせの調査に必要な間だけ、minoriの担当者1人にこの内容を見せられます。{SUPPORT_VIEW_EXPLANATION.limits}</p>
      <p>担当者コードがまだないときは、先に<ScreenLink className="support-access__link" to="/support" transition="forward">サポート</ScreenLink>へ問い合わせてください。</p>
      <SupportAccessOnWeb organizationId={organizationId} covering={target} asks={target} request={request} now={now} />
    </section>
  );
}

export function SupportAccessSettingsCard({ organizationId, gardenName, managed, request = apiFetch, now = systemNow }: {
  readonly organizationId: string;
  readonly gardenName: string;
  readonly managed: boolean;
  readonly request?: ApiFetch;
  readonly now?: () => number;
}) {
  const titleId = useId();
  return (
    <section className="settings-card" aria-labelledby={titleId}>
      <div>
        <h2 id={titleId}>サポートに見せている内容</h2>
        <p>{gardenName}で、minoriの担当者に見せる許可の一覧です。{SUPPORT_VIEW_EXPLANATION.limits}</p>
        <p className="settings-note">AI結果{managed ? "と園の共有" : ""}は、それぞれの詳細の画面から許可できます。{managed ? "AI結果を許可できるのは、作った本人だけです。" : ""}</p>
        <SupportAccessOnWeb
          organizationId={organizationId}
          covering={null}
          asks={managed ? { resourceType: "organization_settings", resourceId: organizationId } : null}
          request={request}
          now={now}
        />
      </div>
    </section>
  );
}
