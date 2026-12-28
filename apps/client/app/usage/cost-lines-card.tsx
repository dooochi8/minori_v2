import { CORE6_FEATURES, COST_LINE_MAX_JPY, COST_LINE_MIN_JPY, isCostStoppedFeatureId, type ChangedCostLines, type CostLinesChangeRequest, type OrganizationCostLines, type OrganizationUsage } from "@minori/contracts";
import { useRef, useState, type FormEvent } from "react";
import { useLocation } from "react-router";

import { useFocusOnChange } from "../platform/use-focus-on-change";
import { ROLE_LABELS } from "../role-labels";
import { changeCostLines, costLinesFailureNeedsReload, enteredCostLines, faultyCostLinesField, monthlyCostJpyMicros, yenToMicros, type CostLinesField } from "./cost-lines";
import { COST_LINES_ESTIMATE, COST_LINES_FAILURE_MESSAGES, COST_LINES_ID, COST_REACHED_NOTES, STOP_LINE_BELOW_ONE_IMAGE_NOTE, type CostLinesFailure } from "./cost-lines-copy";
import { formatUsageYen } from "./model";

type Step =
  | Readonly<{ kind: "idle"; outcome: "untouched" | "closed" | "changed" | CostLinesFailure }>
  | Readonly<{ kind: "editing"; expectedVersion: number; warning: string; stop: string; sending: boolean; failure: Readonly<{ message: string; field: CostLinesField | null }> | null }>;

type Editing = Extract<Step, { kind: "editing" }>;

const UNTOUCHED: Step = { kind: "idle", outcome: "untouched" };
const STOPPED_NAMES = CORE6_FEATURES.filter((feature) => isCostStoppedFeatureId(feature.id)).map((feature) => feature.name).join("と");

function refused(step: Editing, reason: CostLinesFailure, field: CostLinesField | null): Editing {
  return { ...step, sending: false, failure: { message: COST_LINES_FAILURE_MESSAGES[reason], field } };
}

function reachedNote({ stop_jpy: stop, reached, image_reservation_jpy: image }: OrganizationCostLines) {
  if (image !== null && stop < image) return STOP_LINE_BELOW_ONE_IMAGE_NOTE;
  return reached === null ? null : COST_REACHED_NOTES[reached];
}

function CostLinesOutcome({ outcome }: { readonly outcome: Extract<Step, { kind: "idle" }>["outcome"] }) {
  switch (outcome) {
    case "untouched":
    case "closed": return null;
    case "changed": return <p className="form-message form-message--accepted" role="status">額を変えました。</p>;
    default: return <p className="form-message form-message--error" role="alert">{COST_LINES_FAILURE_MESSAGES[outcome]}</p>;
  }
}

function CostLinesForm({ step, imageJpy, onEdit, onSubmit, onCancel }: {
  readonly step: Editing;
  readonly imageJpy: number | null;
  readonly onEdit: (entered: Partial<Pick<Editing, "warning" | "stop">>) => void;
  readonly onSubmit: () => void;
  readonly onCancel: () => void;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!step.sending) onSubmit();
  }
  const amount = { type: "text", inputMode: "numeric", autoComplete: "off", maxLength: 10 } as const;
  const checked = (field: CostLinesField) => step.failure?.field === field
    ? { "aria-invalid": true, "aria-describedby": "cost-lines-range cost-lines-failure" } as const
    : { "aria-describedby": "cost-lines-range" } as const;
  return (
    <form className="cost-lines-form" onSubmit={submit} noValidate>
      <fieldset disabled={step.sending}>
        <label htmlFor="cost-lines-warning">知らせる額（円）</label>
        <input id="cost-lines-warning" {...amount} {...checked("warning")} value={step.warning} onChange={(event) => onEdit({ warning: event.currentTarget.value })} />
        <label htmlFor="cost-lines-stop">止める額（円）</label>
        <input id="cost-lines-stop" {...amount} {...checked("stop")} value={step.stop} onChange={(event) => onEdit({ stop: event.currentTarget.value })} />
        <p id="cost-lines-range" className="usage-note">{COST_LINE_MIN_JPY}円から{COST_LINE_MAX_JPY.toLocaleString("ja-JP")}円まで。止める額をなくすことはできません。{imageJpy === null ? null : `画像1枚は約${imageJpy.toLocaleString("ja-JP")}円で数え、止める額がこれより低いと画像は作れません。`}</p>
        {step.failure === null ? null : <p id="cost-lines-failure" className="form-message form-message--error" role="alert">{step.failure.message}</p>}
        <div className="cost-lines-form__actions">
          <button type="submit">{step.sending ? "変更しています…" : "この額に変える"}</button>
          <button className="secondary-button" type="button" onClick={onCancel}>やめる</button>
        </div>
      </fieldset>
    </form>
  );
}

export function CostLinesCard({ usage, canChange, refreshing, onReload, onSessionRecheck }: {
  readonly usage: OrganizationUsage;
  readonly canChange: boolean;
  readonly refreshing: boolean;
  readonly onReload: () => void;
  readonly onSessionRecheck: () => void;
}) {
  const [step, setStep] = useState<Step>(UNTOUCHED);
  const [changed, setChanged] = useState<ChangedCostLines | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const { hash } = useLocation();
  const { cost_lines: read } = usage;
  const lines = changed !== null && changed.version > read.version ? { ...read, ...changed, reached: null } : read;
  const note = reachedNote(lines);

  useFocusOnChange(hash, () => hash === `#${COST_LINES_ID}` ? titleRef.current : null);
  useFocusOnChange(step.kind === "editing" ? step.failure ?? step.kind : step.kind, () => {
    if (step.kind === "editing") return document.getElementById(`cost-lines-${step.failure?.field ?? "warning"}`);
    return step.outcome === "untouched" ? null : titleRef.current;
  });

  function open() {
    setStep({ kind: "editing", expectedVersion: lines.version, warning: String(lines.warning_jpy), stop: String(lines.stop_jpy), sending: false, failure: null });
  }

  async function submit(editing: Editing) {
    const entered = enteredCostLines(editing.warning, editing.stop);
    if (entered === null) return setStep(refused(editing, "COST_LINES_NOT_ALLOWED", faultyCostLinesField(editing.warning)));
    setStep({ ...editing, sending: true, failure: null });
    const request: CostLinesChangeRequest = { ...entered, expected_version: editing.expectedVersion };
    const result = await changeCostLines(usage.organization_id, request);
    if (result.kind === "session_changed") {
      setStep(UNTOUCHED);
      return onSessionRecheck();
    }
    if (result.kind === "failed" && !costLinesFailureNeedsReload(result.reason)) return setStep(refused(editing, result.reason, null));
    if (result.kind === "changed") setChanged(result.lines);
    setStep({ kind: "idle", outcome: result.kind === "failed" ? result.reason : "changed" });
    onReload();
  }

  return (
    <section className="usage-card cost-lines" id={COST_LINES_ID} aria-labelledby="cost-lines-title">
      <h2 id="cost-lines-title" ref={titleRef} tabIndex={-1}>今月の利用額と、止める額</h2>
      <p className="usage-note">{COST_LINES_ESTIMATE}</p>
      <dl className="usage-amounts">
        <div><dt>今月の利用額（見積もり・処理中を含む）</dt><dd>{formatUsageYen(monthlyCostJpyMicros(usage))}</dd></div>
        <div><dt>知らせる額</dt><dd>{formatUsageYen(yenToMicros(lines.warning_jpy))}</dd></div>
        <div><dt>止める額</dt><dd>{formatUsageYen(yenToMicros(lines.stop_jpy))}</dd></div>
      </dl>
      {note === null ? null : <p className="cost-lines__reached" role="status"><strong>{note.title}</strong>{note.body}</p>}
      <p className="usage-note">止める額に達すると、{STOPPED_NAMES}は翌月1日（日本時間）まで作れません。文章のAppは止まりませんが、利用額には含みます。</p>
      {step.kind === "idle" ? <CostLinesOutcome outcome={step.outcome} /> : null}
      {canChange ? null : <p className="usage-note">額を変えられるのは{ROLE_LABELS.owner}だけです。</p>}
      {canChange && step.kind === "idle" ? <button className="secondary-button cost-lines__open" type="button" disabled={refreshing} onClick={open}>額を変える</button> : null}
      {step.kind === "editing" ? (
        <CostLinesForm step={step} imageJpy={lines.image_reservation_jpy} onEdit={(entered) => setStep({ ...step, ...entered })} onSubmit={() => void submit(step)} onCancel={() => setStep({ kind: "idle", outcome: "closed" })} />
      ) : null}
    </section>
  );
}
