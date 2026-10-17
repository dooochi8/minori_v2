import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, useSearchParams } from "react-router";
import { MAIL_REPLY_FIXTURES, SEISAKU_FIXTURES, YOUROKU_FIXTURES, mailInputToWire, seisakuInputToWire, yourokuInputToWire, isTextFeatureId, decodeTextDraft, TEXT_FIELDS, type TextDraft, type TextFeatureId } from "@minori/contracts";
import { restoreSession } from "../../app/app-shell-model";
import { useTextGeneration } from "../../app/text-generation/hooks";
import { PersistentTextEditor, useTextEditorTarget, type TextEditorState, type TextEditorSeed } from "../../app/shared-form/persistent-editor";
import "../../app/shared-form/styles.css";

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
  const [carry, setCarry] = useState<{userId:string; organizationId:string; featureId:TextFeatureId; value:TextDraft} | null>(null);
  const [manualText, setManualText] = useState('{}');
  const [useManual, setUseManual] = useState(false);
  const [artifact, setArtifact] = useState<string | null>(null);
  const fixtureInput = featureId === "mail" ? mailInputToWire(MAIL_REPLY_FIXTURES[0].input) : featureId === "seisaku" ? seisakuInputToWire(SEISAKU_FIXTURES[0].input) : yourokuInputToWire(YOUROKU_FIXTURES[0].input);
  const [input, setInput] = useState(JSON.stringify(fixtureInput, null, 2));
  const generation = useTextGeneration({ featureId, organizationId, userId, onUnauthorized: () => setUserId("") });
  useEffect(() => { void restoreSession().then((s) => { if (s.kind === "authenticated") setUserId(s.session.user.id); }); }, []);
  useEffect(() => { setInput(JSON.stringify(fixtureInput, null, 2)); setArtifact(null); setPhase("input"); setCarry(null); setUseManual(false); setEditorState(null); setManualText(JSON.stringify(Object.fromEntries(TEXT_FIELDS[featureId].map((field,index)=>[field,index===0?"":` 生成前の編集 ${field}\n\n末尾  `])))); }, [featureId, organizationId, userId]);
  const run = generation.state.kind === "ready" ? generation.state.run : null;
  const result = run?.status === "succeeded" && run.result?.kind !== "image" ? run.result : null;
  const editableArtifact = params.get("artifactId") ?? artifact ?? result?.reference ?? null;
  const target = useTextEditorTarget(generation.client, editableArtifact);
  const handoff: TextEditorSeed | undefined = useMemo(() => target && result?.reference === target.artifactId && carry?.userId === userId && carry.organizationId === organizationId && carry.featureId === featureId ? {target,value:carry.value} : undefined, [target,result,carry,userId,organizationId,featureId]);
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
      <p>状態 {generation.state.kind} ／ {generation.available ? "ローカルMockで実行可能" : "現在実行できません"}</p>
      <label className="shared-form__field"><span>入力（共通契約のJSON）</span><textarea rows={7} value={input} disabled={generation.busy} onChange={(e) => setInput(e.target.value)} /></label>
      <label><input type="checkbox" checked={useManual} onChange={e=>setUseManual(e.target.checked)} />生成前の手動編集を引き継ぐ</label><label className="shared-form__field"><span>生成前の編集（JSON）</span><textarea value={manualText} onChange={e=>setManualText(e.target.value)} /></label>
      {phase === "input" ? <button disabled={!generation.available || generation.busy} onClick={() => setPhase("privacy")}>確認へ進む</button> : <section><h2>個人情報の確認</h2><p>入力は合成データです。人が内容を確認してください。</p><button disabled={!generation.available || generation.busy} onClick={() => {
        try { const body = JSON.parse(input); const retained = useManual ? (editorState?.kind === "ready" && editorState.target === target ? editorState.value : decodeTextDraft(featureId, manualText)) : null; setCarry(retained ? {userId,organizationId,featureId,value:retained} : null); if (editableArtifact) setArtifact(editableArtifact); void (run ? generation.regenerate(body) : generation.submit(body)); setPhase("input"); } catch { setLoginError("JSONを確認してください。"); }
      }}>確認してMock生成</button><button onClick={() => setPhase("input")}>入力に戻る</button></section>}
      {run ? <p>Run {run.runId} ／ {run.status} ／ {run.settlementStatus} ／ {run.outcome?.kind ?? "結果未確定"}</p> : null}
      {generation.state.kind === "error" ? <p role="alert">{generation.state.reason}</p> : null}
      {generation.state.kind === "acceptance_unknown" ? <p role="alert">受付結果が未確定です。再実行せず履歴を確認してください。</p> : null}
      {result ? <details><summary>不変のAI原文</summary><pre style={{ whiteSpace: "pre-wrap" }}>{result.content}</pre></details> : null}
      {result && editableArtifact !== result.reference ? <button onClick={()=>setParams(previous=>{const next=new URLSearchParams(previous);next.set("artifactId",result.reference);return next;})}>新しい成果物を編集</button> : null}
      {target ? <><p>編集対象 {editableArtifact}</p><PersistentTextEditor target={target} initialDraft={handoff} onChange={setEditorState} copyFields={featureId === "mail" ? ["subject","body"] : []} fieldLabels={{ subject: "件名", body: "本文", draft: "文案", cautions: "注意点", revision_candidates: "修正候補" }} onUnauthorized={() => setUserId("")} /><output aria-label="編集値の観測">{JSON.stringify(editorState && editorState.kind === "ready" ? {kind:editorState.kind,dirty:editorState.dirty,revision:editorState.revision,value:editorState.value} : {kind:editorState?.kind})}</output></> : null}
    </>}
  </main>;
}
createRoot(document.getElementById("root")!).render(<BrowserRouter><Fixture /></BrowserRouter>);
