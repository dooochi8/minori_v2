import React, { useEffect, useMemo, useRef, useState } from "react";
import { useKeyedLayoutSubscription, useKeyedSubscription } from "../../app/platform/use-keyed-subscription.js";
import { useLatest } from "../../app/platform/use-latest.js";
import { createRoot } from "react-dom/client";
import { BrowserRouter, useSearchParams } from "react-router";
import { MAIL_REPLY_FIXTURES, SEISAKU_FIXTURES, YOUROKU_FIXTURES, mailInputToWire, seisakuInputToWire, yourokuInputToWire, isTextFeatureId, decodeTextDraft, TEXT_FIELDS, type TextDraft, type TextFeatureId } from "@minori/contracts";
import { restoreSession } from "../../app/app-shell-model";
import { useTextGeneration, type TextRunReceipt, type TextSubmissionResult } from "../../app/text-generation/hooks";
import { PersistentTextEditor, replaceableTextEditor, textEditorOperating, textEditorUnsaved, useTextEditorTarget, type TextEditorState, type TextEditorSeed } from "../../app/shared-form/persistent-editor";
import "../../app/shared-form/styles.css";

function manualTemplate(featureId: TextFeatureId): string {
  return JSON.stringify(Object.fromEntries(TEXT_FIELDS[featureId].map((field,index)=>[field,index===0?"":` 生成前の編集 ${field}\n\n末尾  `])));
}

function Fixture() {
  const [params, setParams] = useSearchParams();
  const selected = params.get("feature");
  const featureId = isTextFeatureId(selected) ? selected : "mail";
  const organizationId = params.get("organizationId") ?? "preview-garden";
  const [userId, setUserId] = useState("");
  const [loginError, setLoginError] = useState("");
  const [email, setEmail] = useState("owner@example.test");
  const [phase, setPhase] = useState("input");
  const [editorState, setEditorState] = useState<TextEditorState | null>(null);
  const [carry, setCarry] = useState<{receipt:TextRunReceipt<TextFeatureId>; value:TextDraft} | null>(null);
  const [accepted, setAccepted] = useState<TextRunReceipt<TextFeatureId> | null>(null);
  const [submission, setSubmission] = useState<TextSubmissionResult<TextFeatureId> | null>(null);
  const editorCurrent = useRef<TextEditorState | null>(null);
  const [queryText, setQueryText] = useState("");
  const [manualText, setManualText] = useState(() => manualTemplate(featureId));
  const [useManual, setUseManual] = useState(false);
  const [artifact, setArtifact] = useState<string | null>(null);
  const fixtureInput = featureId === "mail" ? mailInputToWire(MAIL_REPLY_FIXTURES[0].input) : featureId === "seisaku" ? seisakuInputToWire(SEISAKU_FIXTURES[0].input) : yourokuInputToWire(YOUROKU_FIXTURES[0].input);
  const [input, setInput] = useState(JSON.stringify(fixtureInput, null, 2));
  const generation = useTextGeneration({ featureId, organizationId, userId, onUnauthorized: () => setUserId("") });
  useKeyedSubscription("restore-session", () => { void restoreSession().then((s) => { if (s.kind === "authenticated") setUserId(s.session.user.id); }); });
  const scopeKey = JSON.stringify([featureId, organizationId, userId]);
  const [trackedScope, setTrackedScope] = useState(scopeKey);
  if (trackedScope !== scopeKey) { setTrackedScope(scopeKey); setInput(JSON.stringify(fixtureInput, null, 2)); setArtifact(null); setPhase("input"); setCarry(null); setUseManual(false); setEditorState(null); setAccepted(null); setSubmission(null); setManualText(manualTemplate(featureId)); }
  useKeyedLayoutSubscription(scopeKey, () => { editorCurrent.current = null; });
  const run = generation.state.kind === "ready" ? generation.state.run : null;
  const result = run?.status === "succeeded" && run.result?.kind !== "image" ? run.result : null;
  const editableArtifact = params.get("artifactId") ?? artifact ?? result?.reference ?? null;
  const target = useTextEditorTarget(generation.client, editableArtifact);
  const liveTarget = useLatest(target);
  const handoff: TextEditorSeed | undefined = useMemo(() => target && result?.reference === target.artifactId && generation.state.kind === "ready" && carry?.receipt.target === generation.state.target ? {target,value:carry.value} : undefined, [target,result,carry,generation.state]);
  const editorIdle = () => target === null || replaceableTextEditor(editorCurrent.current, target) !== null;
  const generationClosed = generation.state.kind === "error" || generation.state.kind === "observation_failed";
  const quota = generation.state.kind === "idle" || generation.state.kind === "ready" ? generation.state.submission : undefined;
  const editorUnsaved = textEditorUnsaved(editorState, target);
  const editorBlocked = target !== null && replaceableTextEditor(editorState, target) === null;
  const observeEditor = (next: TextEditorState) => { if (next.target !== liveTarget.current) return; editorCurrent.current = next; setEditorState(next); };
  useEffect(() => {
    if (result && !params.get("artifactId")) setParams((previous) => { const next = new URLSearchParams(previous); next.set("artifactId", result.reference); return next; }, { replace: true });
  }, [result, params, setParams]);
  const login = async (event: React.FormEvent) => {
    event.preventDefault();
    const response = await fetch("/api/auth/sign-in/email", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: "local-only-preview-password" }) });
    if (!response.ok) { setLoginError("ログインできませんでした。"); return; }
    const session = await restoreSession();
    if (session.kind === "authenticated") { setUserId(session.session.user.id); setLoginError(""); }
  };
  return <main style={{ maxWidth: 760, margin: "auto", padding: 24, fontFamily: "sans-serif", lineHeight: 1.7 }}>
    <h1>共通テキスト保存のローカル検証</h1><p>使い捨てデータとMock AIだけを使います。外部へ送信・提出しません。</p>
    {!userId ? <form onSubmit={login}><label>テストユーザー<input value={email} onChange={(e) => setEmail(e.target.value)} /></label><button type="submit">テスト用にログイン</button><p role="alert">{loginError}</p></form> : <>
      <p>本人 {userId}</p><label>園<select value={organizationId} onChange={(e) => { setCarry(null); setUseManual(false); setParams({ feature: featureId, organizationId: e.target.value }); }}><option value="empty-garden">さくら保育園（先頭園）</option><option value="preview-garden">あおば保育園（2番目園）</option></select></label>
      <label>機能<select value={featureId} onChange={(e) => { setCarry(null); setUseManual(false); setParams({ feature: e.target.value, organizationId }); }}><option value="mail">メール返信</option><option value="seisaku">製作レシピ</option><option value="youroku">指導要録</option></select></label>
      <label>検証用の表示query<input value={queryText} onChange={(e) => setQueryText(e.target.value)} /></label><button onClick={() => setParams((previous) => {
        const protectedKeys = new Set(["feature", "organizationId", "runId", "artifactId"]);
        const next = new URLSearchParams([...previous].filter(([key]) => protectedKeys.has(key)));
        for (const [key, value] of new URLSearchParams(queryText)) if (!protectedKeys.has(key)) next.append(key, value);
        return next;
      })}>表示queryをRouterで更新</button><output aria-label="Router queryの観測">{params.toString()}</output>
      <p>状態 {generation.state.kind} ／ {generation.available ? "ローカルMockで実行可能" : "現在実行できません"}</p>
      <label className="shared-form__field"><span>入力（共通契約のJSON）</span><textarea rows={7} value={input} disabled={generation.busy} onChange={(e) => setInput(e.target.value)} /></label>
      <label><input type="checkbox" checked={useManual} onChange={e=>setUseManual(e.target.checked)} />生成前の手動編集を引き継ぐ</label><label className="shared-form__field"><span>生成前の編集（JSON）</span><textarea value={manualText} onChange={e=>setManualText(e.target.value)} /></label>
      {phase === "input" ? <button disabled={!generation.available || generation.busy || generationClosed || editorBlocked} onClick={() => { if (editorIdle()) setPhase("privacy"); }}>確認へ進む</button> : <section><h2>個人情報の確認</h2><p>入力は合成データです。人が内容を確認してください。</p><button disabled={!generation.available || generation.busy || generationClosed || editorBlocked} onClick={() => {
        if (!editorIdle()) return;
        try {
          const body = JSON.parse(input);
          const current = editorCurrent.current;
          const retained = useManual ? (current?.kind === "ready" && current.target === target ? current.value : decodeTextDraft(featureId, manualText)) : null;
          setCarry(null); setAccepted(null); setSubmission(null);
          if (editableArtifact) setArtifact(editableArtifact);
          const onAccepted = (receipt: TextRunReceipt<TextFeatureId>) => { setAccepted(receipt); setCarry(retained ? {receipt,value:retained} : null); };
          void (run ? generation.regenerate(body, {onAccepted}) : generation.submit(body, {onAccepted})).then(setSubmission);
          setPhase("input");
        } catch { setLoginError("JSONを確認してください。"); }
      }}>確認してMock生成</button><button onClick={() => setPhase("input")}>入力に戻る</button></section>}
      {run ? <p>Run {run.runId} ／ {run.status} ／ {run.settlementStatus} ／ {run.outcome?.kind ?? "結果未確定"}</p> : null}
      {generation.state.kind === "observation_failed" ? <section><p role="alert">実行結果を取得できませんでした。受付済みの実行を再確認できます。</p><button onClick={() => generation.retryObservation()}>実行結果を再確認</button></section> : null}
      {quota?.kind === "quota_rejected" ? <p role="alert">{quota.retry === "explicit" ? "利用枠を超えています。入力内容を保持しています。利用枠を確認してから、もう一度操作してください。" : "利用枠を超えています。受付情報を端末から削除できないため再送を停止しています。入力内容は保持しています。"}</p> : null}
      {submission?.kind === "rejected" && submission.reason === "storage_unavailable" ? <p role="alert">受付状態を端末に保存できません。入力内容を保持しています。端末保存の復旧後にもう一度操作してください。</p> : null}
      <output aria-label="実行状態の観測">{JSON.stringify({kind:generation.state.kind,busy:generation.busy,...(generation.state.kind === "ready" ? {runId:generation.state.run.runId,submission:generation.state.submission} : {})})}</output>
      <output aria-label="受付の観測">{JSON.stringify({kind:submission?.kind,reason:submission?.kind === "rejected" || submission?.kind === "quota_rejected" ? submission.reason : undefined,retry:submission?.kind === "quota_rejected" ? submission.retry : undefined,runId:accepted?.target.runId,parentRunId:accepted?.parentRunId,targetMatches:accepted !== null && (generation.state.kind === "ready" || generation.state.kind === "observation_failed") && generation.state.target === accepted.target})}</output>
      {generation.state.kind === "error" ? <p role="alert">{generation.state.reason}</p> : null}
      {generation.state.kind === "acceptance_unknown" ? <section><p role="alert">受付結果が未確定です。再実行せず履歴を確認してください。</p>
        {generation.recovery?.operations.includes("confirm") ? <button onClick={() => { void generation.confirmUnknown().then(setSubmission); }}>同じ内容で受付を確認</button> : null}
        {generation.recovery?.operations.includes("release") && !generation.recovery.operations.includes("confirm") ? <><p>送信した内容がこの画面に残っていないため、受付を確認できません。履歴で実行済みか確認してから解除してください。解除後に送ると二重に実行される場合があります。</p><button onClick={() => { generation.discardUnknown(); }}>未確定の受付を解除</button></> : null}
      </section> : null}
      {result ? <details><summary>不変のAI原文</summary><pre style={{ whiteSpace: "pre-wrap" }}>{result.content}</pre></details> : null}
      {result && editableArtifact !== result.reference ? <button onClick={()=>setParams(previous=>{const next=new URLSearchParams(previous);next.set("artifactId",result.reference);return next;})}>新しい成果物を編集</button> : null}
      {target ? <><p>編集対象 {editableArtifact}</p><PersistentTextEditor target={target} {...(handoff === undefined ? {} : {initialDraft:handoff})} onChange={observeEditor} copyFields={featureId === "mail" ? ["subject","body"] : []} fieldLabels={{ subject: "件名", body: "本文", draft: "文案", cautions: "注意点", revision_candidates: "修正候補" }} onUnauthorized={() => setUserId("")} /><output aria-label="編集値の観測">{JSON.stringify(editorState && editorState.kind === "ready" ? {kind:editorState.kind,artifactId:editorState.target.artifactId,draftId:editorState.draftId,dirty:editorUnsaved,revision:editorState.revision,value:editorState.value,operating:textEditorOperating(editorState, target)} : {kind:editorState?.kind})}</output></> : null}
    </>}
  </main>;
}
const rootElement = document.getElementById("root");
if (rootElement === null) throw new Error("FIXTURE_ROOT_MISSING");
createRoot(rootElement).render(<BrowserRouter><Fixture /></BrowserRouter>);
