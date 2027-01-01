import type { ConversationRetentionDays, RetentionPolicy, RetentionPreview } from "@minori/contracts";
import { useState } from "react";

import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { TERMS_CONSENT_REQUIRED_MESSAGE } from "../consent/required-copy.js";
import { ROLE_LABELS } from "../role-labels";
import {
  cancelRetentionChange,
  fetchRetentionPolicy,
  formatRetentionDateTime,
  previewRetentionChange,
  scheduleRetentionChange,
  type RetentionFailure,
} from "./model";
import "./styles.css";

type LoadState =
  | Readonly<{ kind: "loading" | "unavailable" }>
  | Readonly<{ kind: "ready"; policy: RetentionPolicy; cancelKey: string }>;

type Step =
  | Readonly<{ kind: "idle"; notice: string | null }>
  | Readonly<{ kind: "previewing"; days: ConversationRetentionDays }>
  | Readonly<{ kind: "previewed" | "scheduling"; days: ConversationRetentionDays; preview: RetentionPreview; key: string; error: string | null }>
  | Readonly<{ kind: "cancelling" }>
  | Readonly<{ kind: "failed"; message: string }>;

const FAILURE_MESSAGES: Readonly<Record<Exclude<RetentionFailure, "signed_out" | "consent_required">, string>> = {
  forbidden: `保持期間を変更できるのは${ROLE_LABELS.owner}だけです。`,
  conflict: "保持期間の設定が更新されていたため、表示を更新しました。内容を確認してから、もう一度お試しください。",
  pending: "すでに予約中の変更があります。取り消してから、もう一度お試しください。",
  applying: "前の変更を既存のデータに適用しています。しばらくしてから、もう一度お試しください。",
  unavailable: "保持期間の設定を変更できませんでした。時間をおいて再度お試しください。",
};

function previewSummary(current: ConversationRetentionDays, days: ConversationRetentionDays, preview: RetentionPreview): string {
  if (days > current) {
    if (preview.affected_count === 0) return "保持期限が延びるデータはありません。削除済みのデータは戻りません。";
    return `保持期限が延びるデータは${preview.affected_count}件です。発効までに期限が切れたデータと削除済みのデータは戻りません。`;
  }
  if (preview.affected_count === 0) return "保持期限が短くなるデータはありません。";
  return `保持期限が短くなるデータは${preview.affected_count}件です。そのうち${preview.immediate_count}件は、発効した時点で削除の対象になります。`;
}

export function RetentionSettingsCard({ organizationId, gardenName, onSessionRecheck }: {
  organizationId: string;
  gardenName: string;
  onSessionRecheck: () => void;
}) {
  const [load, setLoad] = useState<LoadState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<ConversationRetentionDays | null>(null);
  const [step, setStep] = useState<Step>({ kind: "idle", notice: null });

  useKeyedSubscription(JSON.stringify(["retention", organizationId, attempt]), (signal) => {
    fetchRetentionPolicy(organizationId, signal).then((result) => {
      if (signal.aborted) return;
      switch (result.kind) {
        case "signed_out":
        case "consent_required":
          onSessionRecheck();
          return;
        case "ready":
          setLoad({ kind: "ready", policy: result.policy, cancelKey: crypto.randomUUID() });
          return;
        case "forbidden":
        case "conflict":
        case "pending":
        case "applying":
        case "unavailable":
          setLoad({ kind: "unavailable" });
      }
    }).catch(() => {
      if (!signal.aborted) setLoad({ kind: "unavailable" });
    });
  });

  function reload(notice: string | null) {
    setLoad({ kind: "loading" });
    setSelected(null);
    setStep({ kind: "idle", notice });
    setAttempt((value) => value + 1);
  }

  function fail(failure: RetentionFailure, retry: (message: string) => Step = (message) => ({ kind: "failed", message })) {
    switch (failure) {
      case "consent_required":
        setStep({ kind: "failed", message: TERMS_CONSENT_REQUIRED_MESSAGE });
        onSessionRecheck();
        return;
      case "signed_out":
        onSessionRecheck();
        return;
      case "conflict":
      case "pending":
        reload(FAILURE_MESSAGES[failure]);
        return;
      case "forbidden":
      case "applying":
      case "unavailable":
        setStep(retry(FAILURE_MESSAGES[failure]));
    }
  }

  async function preview(days: ConversationRetentionDays) {
    setStep({ kind: "previewing", days });
    try {
      const result = await previewRetentionChange(organizationId, days);
      if (result.kind === "ready") setStep({ kind: "previewed", days, preview: result.preview, key: crypto.randomUUID(), error: null });
      else fail(result.kind);
    } catch {
      fail("unavailable");
    }
  }

  async function schedule(days: ConversationRetentionDays, previewed: RetentionPreview, key: string) {
    setStep({ kind: "scheduling", days, preview: previewed, key, error: null });
    const retry = (message: string): Step => ({ kind: "previewed", days, preview: previewed, key, error: message });
    try {
      const result = await scheduleRetentionChange(organizationId, days, key);
      if (result.kind === "scheduled") reload(`${days}日への変更を予約しました。${formatRetentionDateTime(result.change.effective_at)}に発効します。`);
      else fail(result.kind, retry);
    } catch {
      fail("unavailable", retry);
    }
  }

  async function cancel(key: string) {
    setStep({ kind: "cancelling" });
    try {
      const result = await cancelRetentionChange(organizationId, key);
      if (result.kind === "cancelled") reload("予約していた変更を取り消しました。保持期間は変わりません。");
      else if (result.kind === "nothing_pending") reload("取り消す予約はありませんでした。");
      else fail(result.kind);
    } catch {
      fail("unavailable");
    }
  }

  const busy = step.kind === "previewing" || step.kind === "scheduling" || step.kind === "cancelling";

  return (
    <section className="settings-card" aria-labelledby="retention-settings-title">
      <div>
        <h2 id="retention-settings-title">会話の保持期間</h2>
        <p>{gardenName}の文章のAI結果・下書き・共有を保存する期間です。変更できるのは{ROLE_LABELS.owner}だけで、予約から7日後に発効します。変更は既存のデータにも適用します。長くしても、削除済みのデータは戻りません。</p>
        {load.kind === "loading" ? <p className="settings-note" role="status">保持期間を確認しています…</p> : null}
        {load.kind === "unavailable" ? (
          <div className="retention-panel">
            <p className="form-message form-message--error" role="alert">保持期間を表示できません。</p>
            <button className="secondary-button" type="button" onClick={() => reload(null)}>もう一度取得する</button>
          </div>
        ) : null}
        {load.kind === "ready" ? (
          <div className="retention-panel">
            <dl className="profile-list">
              <div><dt>現在の保持期間</dt><dd>{load.policy.days}日</dd></div>
            </dl>
            {load.policy.pending !== null ? (
              <div className="retention-pending">
                <p><strong>{load.policy.pending.days}日への変更を予約中です。</strong>{formatRetentionDateTime(load.policy.pending.effective_at)}に発効します。発効までは取り消せます。</p>
                {load.policy.can_change ? (
                  <button className="secondary-button" type="button" disabled={busy}
                    onClick={() => void cancel(load.cancelKey)}>
                    {step.kind === "cancelling" ? "取り消しています…" : "予約を取り消す"}
                  </button>
                ) : null}
              </div>
            ) : load.policy.can_change ? (
              <div className="retention-form">
                <label className="retention-field">
                  <span>新しい保持期間</span>
                  <select
                    value={selected ?? ""}
                    disabled={busy}
                    onChange={(event) => {
                      const days = load.policy.options.find((option) => String(option) === event.currentTarget.value) ?? null;
                      setSelected(days);
                      setStep({ kind: "idle", notice: null });
                    }}
                  >
                    <option value="">選んでください</option>
                    {load.policy.options.filter((option) => option !== load.policy.days).map((option) => (
                      <option key={option} value={option}>{option}日</option>
                    ))}
                  </select>
                </label>
                {step.kind === "previewed" || step.kind === "scheduling" ? (
                  <div className="retention-preview" role="status">
                    <p>{step.days}日に変更すると、{formatRetentionDateTime(step.preview.effective_at)}に発効します。</p>
                    <p>{previewSummary(load.policy.days, step.days, step.preview)}</p>
                    {step.error !== null ? <p className="form-message form-message--error" role="alert">{step.error}</p> : null}
                    <div className="retention-actions">
                      <button type="button" disabled={busy} onClick={() => void schedule(step.days, step.preview, step.key)}>
                        {step.kind === "scheduling" ? "予約しています…" : "この内容で変更を予約"}
                      </button>
                      <button className="secondary-button" type="button" disabled={busy} onClick={() => setStep({ kind: "idle", notice: null })}>やめる</button>
                    </div>
                  </div>
                ) : (
                  <button className="secondary-button" type="button" disabled={selected === null || busy}
                    onClick={() => { if (selected !== null) void preview(selected); }}>
                    {step.kind === "previewing" ? "確認しています…" : "影響を確認する"}
                  </button>
                )}
              </div>
            ) : (
              <p className="settings-note">保持期間を変更できるのは{ROLE_LABELS.owner}だけです。</p>
            )}
          </div>
        ) : null}
        {step.kind === "idle" && step.notice !== null ? <p className="settings-note" role="status">{step.notice}</p> : null}
        {step.kind === "failed" ? <p className="form-message form-message--error" role="alert">{step.message}</p> : null}
      </div>
    </section>
  );
}
