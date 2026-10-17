import { useEffect, useMemo, useRef, useState } from "react";
import { decodeTextDraft, TEXT_FIELDS, type TextDocument, type TextVersion, type TextShareVisibility, type TextFeatureId } from "@minori/contracts";
import { TextClientError, type TextClient, type TextSnapshot } from "../text-generation/client.js";
import { createTextEditorTarget, textEditorSeed, textEditorState, textEditorCopy, type TextEditorTarget, type TextEditorSeed, type TextEditorState, type TextField } from "./persistent-editor-model.js";
export type { TextEditorTarget, TextEditorSeed, TextEditorState, TextField } from "./persistent-editor-model.js";

export function useTextEditorTarget<F extends TextFeatureId>(client: TextClient<F>, artifactId: string | null): TextEditorTarget<F> | null {
  return useMemo(() => artifactId === null ? null : createTextEditorTarget(client, artifactId), [client, artifactId]);
}
const messages = { conflict: "別の端末で下書きが更新されました。内容を確認してから再読込してください。", unauthorized: "ログインを確認してください。", forbidden: "この園の下書きを表示できません。", not_found: "下書きが見つからないか保存期限が過ぎています。", invalid: "下書きの内容を確認してください。", unknown: "保存結果を確認できません。再読込して確認してください。", unavailable: "下書きを取得できませんでした。" };
export function PersistentTextEditor<F extends TextFeatureId>({ target, initialDraft, onChange, fieldLabels, copyFields = [], onUnauthorized }: {
  readonly target: TextEditorTarget<F>; readonly initialDraft?: TextEditorSeed<NoInfer<F>>; readonly onChange?: (state: TextEditorState<NoInfer<F>>) => void;
  readonly fieldLabels?: Readonly<Partial<Record<TextField<NoInfer<F>>, string>>>; readonly copyFields?: readonly TextField<NoInfer<F>>[]; readonly onUnauthorized?: () => void;
}) {
  const { client, artifactId } = target;
  const active = useRef<TextEditorTarget<F> | null>(target); active.current = target;
  type EditorRecord = { target: TextEditorTarget<F>; document: TextDocument; text: string; versions: readonly TextVersion[]; snapshot: TextSnapshot | null };
  const [record, setRecord] = useState<EditorRecord | null>(null);
  const [error, setError] = useState<{ target: TextEditorTarget<F>; message: string } | null>(null);
  const [copyError, setCopyError] = useState<{ target: TextEditorTarget<F>; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const openKey = useMemo(() => crypto.randomUUID(), [target, attempt]);
  const lock = useRef(false);
  const latest = useRef(record); latest.current = record;
  const controller = useRef<AbortController | null>(null);
  const callbacks = useRef({ onChange, onUnauthorized }); callbacks.current = { onChange, onUnauthorized };
  const seed = useRef(initialDraft); seed.current = initialDraft;
  const value = record?.target === target ? record : null;
  const fields = value === null ? null : decodeTextDraft(client.scope.featureId, value.text);
  const dirty = value !== null && textEditorState(target, value.document, value.text).dirty;
  function publish(next: EditorRecord) {
    if (active.current !== target || controller.current?.signal.aborted) return;
    latest.current = next; setRecord(next);
    callbacks.current.onChange?.(textEditorState(target, next.document, next.text));
  }
  function report(reason: unknown) {
    if (active.current !== target) return;
    const code = reason instanceof TextClientError ? reason.code : "unavailable";
    setError({ target, message: messages[code] });
    if (latest.current?.target !== target) callbacks.current.onChange?.({ kind: "unavailable", target });
    if (code === "unauthorized" || code === "forbidden" || code === "not_found") {
      latest.current = null; setRecord(null); callbacks.current.onChange?.({ kind: "unavailable", target }); callbacks.current.onUnauthorized?.();
    }
  }
  useEffect(() => {
    const abort = new AbortController(); controller.current = abort; active.current = target;
    lock.current = false; setBusy(false); setError(null); setCopyError(null); latest.current = null; setRecord(null);
    callbacks.current.onChange?.({ kind: "loading", target });
    const load = async () => {
      try {
        const initialText = textEditorSeed(target, seed.current);
        const document = await client.createDraft(artifactId, openKey, abort.signal, initialText);
        const versions = await client.versions(document.id, abort.signal);
        if (active.current === target && !abort.signal.aborted) publish({ target, document, text: document.text, versions, snapshot: null });
      } catch (reason) { if (!abort.signal.aborted && active.current === target) report(reason); }
    };
    void load();
    return () => { abort.abort(); if (active.current === target) active.current = null; };
  }, [target, attempt, openKey]);

  async function act(kind: "autosave" | "save" | "restore" | "share" | "copy" | "revoke", argument?: number | TextShareVisibility | TextField<F>) {
    const initial = latest.current;
    const signal = controller.current?.signal;
    if (lock.current || initial?.target !== target || signal?.aborted) return;
    lock.current = true; setBusy(true); setError(null);
    if (kind === "copy") setCopyError(null);
    try {
      let document = initial.document;
      let versions = initial.versions;
      let snapshot = initial.snapshot;
      if (kind === "autosave" || kind === "save" || kind === "share") {
        if (textEditorState(target, document, initial.text).dirty || kind === "save") document = await client.save(document, initial.text, kind === "save", crypto.randomUUID(), signal);
      }
      if (kind === "restore" && typeof argument === "number") document = await client.restore(document, argument, crypto.randomUUID(), signal);
      if (kind === "share" && (argument === "organization" || argument === "administrators")) snapshot = await client.share(document, argument, crypto.randomUUID(), signal);
      if (kind === "revoke" && snapshot !== null) snapshot = await client.revoke(snapshot.id, crypto.randomUUID(), undefined, signal);
      if (kind === "save") versions = await client.versions(document.id, signal);
      if (kind === "copy") {
        await client.draft(document.id, signal);
        const now = latest.current;
        if (active.current !== target || now?.target !== target || signal?.aborted) return;
        // 認可待ち中の追加入力も、同じ対象の現在値からコピーする。
        const text = textEditorCopy(client.scope.featureId, now.text, typeof argument === "string" ? argument as TextField<F> : undefined);
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          if (active.current === target && !signal?.aborted) setCopyError({ target, message: "コピーできませんでした。本文を選択してコピーしてください。" });
          return;
        }
      }
      const now = latest.current;
      if (active.current !== target || now?.target !== target || signal?.aborted) return;
      publish({ ...now, document, versions, snapshot, text: kind === "restore" && now.text === initial.text ? document.text : now.text });
    } catch (reason) { if (!signal?.aborted && active.current === target) report(reason); }
    finally { if (active.current === target && !signal?.aborted) { lock.current = false; setBusy(false); } }
  }
  useEffect(() => {
    if (value === null || !dirty || busy || error?.target === target) return;
    const timer = setTimeout(() => { void act("autosave"); }, 500);
    return () => clearTimeout(timer);
  }, [value, dirty, busy, error, target]);
  const failed = error?.target === target;
  return <section className="shared-form-panel" aria-label="下書きの編集と保存">
    <h2>下書き</h2><p>人が内容を確認してから使ってください。</p>
    {failed ? <p role="alert">{error.message}</p> : copyError?.target === target ? <p role="alert">{copyError.message}</p> : null}
    {value !== null && fields !== null ? <>
      <p>下書き revision {value.document.revision}・保存した版 {value.versions.length}/20</p>
      {TEXT_FIELDS[client.scope.featureId].map((field) => <div key={field}><label className="shared-form__field"><span>{fieldLabels?.[field as TextField<F>] ?? field}</span>
        <textarea value={(fields as unknown as Record<string, string>)[field]} disabled={Boolean(failed)} onChange={(event) => {
          const now = latest.current;
          if (now?.target !== target || active.current !== target) return;
          const currentFields = decodeTextDraft(client.scope.featureId, now.text);
          if (currentFields === null) return;
          const text = JSON.stringify({ ...currentFields, [field]: event.target.value });
          if (decodeTextDraft(client.scope.featureId, text) !== null) publish({ ...now, text });
        }} /></label>
        {(copyFields as readonly string[]).includes(field) ? <button type="button" disabled={busy || Boolean(failed)} onClick={() => { void act("copy", field as TextField<F>); }}>{fieldLabels?.[field as TextField<F>] ?? field}をコピー</button> : null}
      </div>)}
      <p role="status">{busy ? "保存内容を確認しています…" : dirty ? "下書きを保存します…" : "下書きを保存しました。"}</p>
      <button type="button" disabled={busy || Boolean(failed)} onClick={() => { void act("save"); }}>版を保存</button>
      <button type="button" disabled={busy || Boolean(failed)} onClick={() => { void act("copy"); }}>コピー</button>
      <button type="button" disabled={busy || Boolean(failed)} onClick={() => { void act("share", "organization"); }}>園内に共有</button>
      <button type="button" disabled={busy || Boolean(failed)} onClick={() => { void act("share", "administrators"); }}>管理者に共有</button>
      <ul>{value.versions.map((version) => <li key={version.version}>保存版 {version.version} <button type="button" disabled={busy || Boolean(failed)} onClick={() => { void act("restore", version.version); }}>この版に戻す</button></li>)}</ul>
      {value.snapshot?.status === "active" ? <section aria-label="共有snapshot"><p>共有しました。下書きを変更しても共有した内容は変わりません。</p><p>共有ID {value.snapshot.id}</p><pre>{value.snapshot.content}</pre><button type="button" disabled={busy || Boolean(failed)} onClick={() => { void act("revoke"); }}>共有を解除</button></section> : null}
    </> : !failed ? <p role="status">下書きを取得しています…</p> : null}
    {failed ? <button type="button" onClick={() => setAttempt((n) => n + 1)}>保存内容を再読込</button> : null}
  </section>;
}
