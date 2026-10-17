import { useEffect, useRef, useState } from "react";

import {
  createSharedFormState,
  presentSharedForm,
  reduceSharedForm,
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
  const onRunRef = useRef(onRun);
  const documentRef = useRef(formDocument);
  onRunRef.current = onRun;
  documentRef.current = formDocument;
  const dispatch = (action: SharedFormAction) => {
    setState((current) => reduceSharedForm(current, action, privacyNoticeRequired));
  };
  const startNewDocument = () => {
    if (!window.confirm("入力、下書き、AI原文、保存した版、共有した内容を破棄して、新しく作成しますか？")) return;
    setState(createSharedFormState());
    setFormDocument(null);
    setSnapshot(null);
    setShareError(null);
  };
  useEffect(() => {
    if (state.phase !== "running") return undefined;
    let active = true;
    const run = onRunRef.current;
    const mode = documentRef.current === null ? "initial" : "regenerate";
    void run(state.input, mode).then(
      (outcome) => {
        if (!active) return;
        if (outcome.kind === "completed") {
          setFormDocument((current) =>
            current === null ? beginFormDocument(outcome.draft) : regenerateFormDocument(current, outcome.draft),
          );
        }
        dispatch({ type: "finish", outcome });
      },
      () => {
        if (active) dispatch({ type: "finish", outcome: { kind: "failed" } });
      },
    );
    return () => {
      active = false;
    };
    // onRun is read once per running phase so a later identity change cannot start a second run.
  }, [state.input, state.phase]);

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
      {state.phase === "input" ? <button type="submit">確認へ進む</button> : null}
      {state.phase === "privacy" ? (
        <section className="shared-form-panel shared-form-panel--privacy" aria-labelledby="shared-form-privacy">
          <h2 id="shared-form-privacy">個人情報の確認</h2>
          <p>入力に個人情報が含まれるときは、実行前に確認します。この画面は外部へ送信しません。</p>
          <button type="submit">確認して続ける</button>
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
