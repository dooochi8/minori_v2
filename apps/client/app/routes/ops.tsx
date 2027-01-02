import "../ops/styles.css";

import type { ShownOpsOrganizationChange } from "@minori/contracts";
import { useState } from "react";

import { useSession } from "../app-shell-hooks";
import { OpsApplicationsSection } from "../ops/applications";
import { fetchOpsOverview, type OpsOverviewResult } from "../ops/model";
import { OpsOverviewView } from "../ops/overview";
import { OpsSupportAccessSection } from "../ops/support-access";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { UnmatchedScreen } from "../route-fallback";
import { BrandLink } from "../brand-mark";

export function meta() {
  return [{ title: "ページが見つかりません | minori" }];
}

type OpsPanelState = OpsOverviewResult | Readonly<{ kind: "loading" }>;

function OpsPanel({ operatorUserId }: { operatorUserId: string }) {
  const [state, setState] = useState<OpsPanelState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  useKeyedSubscription(String(attempt), (signal) => {
    void fetchOpsOverview(operatorUserId, signal).then((result) => {
      if (!signal.aborted) setState(result);
    }).catch(() => {
      if (!signal.aborted) setState({ kind: "unavailable" });
    });
  });
  const organizationChanged = ({ organization_id: organizationId, ...patch }: ShownOpsOrganizationChange) => {
    setState((current) => current.kind !== "ready" ? current : {
      kind: "ready",
      overview: {
        ...current.overview,
        organizations: current.overview.organizations.map((organization) => organization.id === organizationId
          ? { ...organization, ...patch }
          : organization),
      },
    });
  };
  const refresh = () => {
    setState({ kind: "loading" });
    setAttempt((value) => value + 1);
  };
  if (state.kind === "loading") return <p role="status" className="ops-note">読み込んでいます…</p>;
  if (state.kind === "not_found") return <UnmatchedScreen page={{ kind: "not_found" }} />;
  return (
    <main id="main-content" className="ops-page" aria-labelledby="ops-title">
      <title>運営 | minori</title>
      <BrandLink size="compact" />
      <h1 id="ops-title">運営</h1>
      <p className="ops-note">園の新設申請を審査し、園ごとに AI App を止めたり一時追加枠を付けたりし、園・ユーザー・利用状況・エラー・監査を本文なしで確かめる画面です。本文を開けるのは、利用者が「サポート閲覧」であなたに許可したものだけです。</p>
      {state.kind === "ready" ? <OpsApplicationsSection /> : null}
      {state.kind === "ready" ? <OpsSupportAccessSection operatorUserId={operatorUserId} /> : null}
      {state.kind === "ready" ? <OpsOverviewView overview={state.overview} onRefresh={refresh} onOrganizationChanged={organizationChanged} /> : (
        <section className="ops-message" aria-labelledby="ops-error-title">
          <h2 id="ops-error-title" role="alert">運営画面の情報を取得できません</h2>
          <p>時間をおいて、もう一度取得してください。</p>
          <button type="button" className="secondary-button" onClick={refresh}>もう一度取得する</button>
        </section>
      )}
    </main>
  );
}

export default function Ops() {
  const session = useSession();
  if (session.state.kind === "restoring") return <p role="status" className="ops-note">読み込んでいます…</p>;
  if (session.state.kind !== "authenticated") return <UnmatchedScreen page={{ kind: "not_found" }} />;
  const operatorUserId = session.state.session.user.id;
  return <OpsPanel key={operatorUserId} operatorUserId={operatorUserId} />;
}
