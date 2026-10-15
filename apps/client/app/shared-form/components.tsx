import { useEffect, useRef, useState } from "react";

import {
  createSharedFormState,
  presentSharedForm,
  reduceSharedForm,
  type SharedFormAction,
  type SharedFormOutcome,
} from "./model";

export function SharedForm({
  privacyNoticeRequired,
  onRun,
}: {
  readonly privacyNoticeRequired: boolean;
  readonly onRun: (input: string) => Promise<SharedFormOutcome>;
}) {
  const [state, setState] = useState(createSharedFormState);
  const onRunRef = useRef(onRun);
  onRunRef.current = onRun;
  const dispatch = (action: SharedFormAction) => {
    setState((current) => reduceSharedForm(current, action, privacyNoticeRequired));
  };
  useEffect(() => {
    if (state.phase !== "running") return undefined;
    let active = true;
    const run = onRunRef.current;
    void run(state.input).then(
      (outcome) => {
        if (active) dispatch({ type: "finish", outcome });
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
      {state.phase === "running" ? <p className="shared-form-panel" role="status">実行中です。下書きができるまで待ってください。</p> : null}
      {view !== null ? (
        <section className={`shared-form-panel shared-form-panel--${view.tone}`} role="status" aria-labelledby="shared-form-result">
          <h2 id="shared-form-result">{view.title}</h2>
          <p>{view.detail}</p>
          {view.tone === "draft" ? <p className="shared-form-draft">{view.draft}</p> : null}
          <button className="secondary-button" type="button" onClick={() => dispatch({ type: "back" })}>入力に戻る</button>
        </section>
      ) : null}
    </form>
  );
}
