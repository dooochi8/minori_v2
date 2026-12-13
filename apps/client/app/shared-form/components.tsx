import { useState } from "react";

import { useAbortScope } from "../platform/use-abort-scope.js";

import {
  createSharedFormState,
  presentSharedForm,
  reduceSharedForm,
  sharedFormRunStarts,
  type SharedFormAction,
  type SharedFormOutcome,
} from "./model";
import { VersionSharePanel } from "./version-panel";
import { type SampleRunMode } from "./sample-run";
import {
  autosaveFormDocument,
  beginFormDocument,
  regenerateFormDocument,
  restoreFormVersion,
  saveFormVersion,
  shareFormDocument,
  type DraftVisibility,
  type FormDocument,
  type ShareSnapshot,
} from "./version-share";

export function SharedForm({
  privacyNoticeRequired,
  onRun,
}: {
  readonly privacyNoticeRequired: boolean;
  readonly onRun: (input: string, mode: SampleRunMode) => Promise<SharedFormOutcome>;
}) {
  const [state, setState] = useState(createSharedFormState);
  const [formDocument, setFormDocument] = useState<FormDocument | null>(null);
  const [snapshot, setSnapshot] = useState<ShareSnapshot | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const runs = useAbortScope();
  const finish = (outcome: SharedFormOutcome) => {
    setState((current) => reduceSharedForm(current, { type: "finish", outcome }, privacyNoticeRequired));
  };
  const startRun = (input: string, mode: SampleRunMode) => {
    const controller = runs.renew();
    const settled = () => {
      const current = !controller.signal.aborted;
      runs.release(controller);
      return current;
    };
    void onRun(input, mode).then(
      (outcome) => {
        if (!settled()) return;
        if (outcome.kind === "completed") {
          setFormDocument((current) =>
            current === null ? beginFormDocument(outcome.draft) : regenerateFormDocument(current, outcome.draft),
          );
        }
        finish(outcome);
      },
      () => {
        if (settled()) finish({ kind: "failed" });
      },
    );
  };
  const dispatch = (action: SharedFormAction) => {
    const next = reduceSharedForm(state, action, privacyNoticeRequired);
    setState(next);
    if (sharedFormRunStarts(state, next, runs.current() !== null)) {
      startRun(next.input, formDocument === null ? "initial" : "regenerate");
    }
  };
  const startNewDocument = () => {
    if (!window.confirm("入力、下書き、AI原文、保存した版、共有した内容を破棄して、新しく作成しますか？")) return;
    setState(createSharedFormState());
    setFormDocument(null);
    setSnapshot(null);
    setShareError(null);
  };

  const view = state.phase === "result" ? presentSharedForm(state.outcome) : null;
  const share = (visibility: DraftVisibility) => {
    if (formDocument === null) return;
    const result = shareFormDocument(formDocument, formDocument.revision, visibility);
    if (result.status === 409) {
      setShareError("版が食い違ったため、共有しませんでした。");
      return;
    }
    setSnapshot(result.snapshot);
    setShareError(null);
  };

  return (
    <form
      className="shared-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (state.phase === "input") dispatch({ type: "continue" });
        if (state.phase === "privacy") dispatch({ type: "confirm" });
      }}
    >
      <label className="shared-form__field" htmlFor="shared-form-input">
        <span>入力</span>
        <textarea
          id="shared-form-input"
          value={state.input}
          disabled={state.phase === "running"}
          onChange={(event) => dispatch({ type: "edit", value: event.target.value })}
        />
      </label>
      {state.input.length > 0 || formDocument !== null ? (
        <button className="secondary-button" type="button" disabled={state.phase === "running"} onClick={startNewDocument}>
          新しく作成
        </button>
      ) : null}
      {state.error !== null ? <p className="form-message form-message--error" role="alert">{state.error}</p> : null}
      {state.phase === "input" ? <button className="form-primary-button" type="submit">確認へ進む</button> : null}
      {state.phase === "privacy" ? (
        <section className="shared-form-panel shared-form-panel--privacy" aria-labelledby="shared-form-privacy">
          <h2 id="shared-form-privacy">個人情報の確認</h2>
          <p>入力に個人情報が含まれるときは、実行前に確認します。この画面は外部へ送信しません。</p>
          <button className="form-primary-button" type="submit">確認して続ける</button>
          <button className="secondary-button" type="button" onClick={() => dispatch({ type: "back" })}>入力に戻る</button>
        </section>
      ) : null}
      {state.phase === "running" ? (
        <p className="shared-form-panel" role="status">
          {formDocument === null
            ? "実行中です。下書きができるまで待ってください。"
            : "再生成しています。いまの下書きはそのままです。"}
        </p>
      ) : null}
      {view !== null ? (
        <section className={`shared-form-panel shared-form-panel--${view.tone}`} role="status" aria-labelledby="shared-form-result">
          <h2 id="shared-form-result">{view.title}</h2>
          <p>{view.detail}</p>
          {view.tone === "draft" && formDocument === null ? <p className="shared-form-draft">{view.draft}</p> : null}
          <button
            className="secondary-button"
            type="button"
            onClick={() => dispatch({ type: "back" })}
          >
            入力に戻る
          </button>
        </section>
      ) : null}
      {formDocument !== null ? (
        <VersionSharePanel
          document={formDocument}
          disabled={state.phase === "running"}
          canRegenerate={state.phase === "result"}
          snapshot={snapshot}
          shareError={shareError}
          onEdit={(value) => setFormDocument((current) => current === null ? current : autosaveFormDocument(current, value))}
          onSave={() => setFormDocument((current) => current === null ? current : saveFormVersion(current))}
          onRestore={(id) => setFormDocument((current) => current === null ? current : restoreFormVersion(current, id))}
          onShare={share}
          onRegenerate={() => dispatch({ type: "rerun" })}
        />
      ) : null}
    </form>
  );
}
