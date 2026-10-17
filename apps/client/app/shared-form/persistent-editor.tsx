import { useEffect, useRef, useState } from "react";
import { decodeTextDraft, TEXT_FIELDS, type TextDocument, type TextVersion, type TextShareVisibility } from "@minori/contracts";
import { TextClientError, type TextClient, type TextSnapshot } from "../text-generation/client.js";

const messages = { conflict: "別の端末で下書きが更新されました。内容を確認してから再読込してください。", unauthorized: "ログインを確認してください。", forbidden: "この園の下書きを表示できません。", not_found: "下書きが見つからないか保存期限が過ぎています。", invalid: "下書きの内容を確認してください。", unknown: "保存結果を確認できません。再読込して確認してください。", unavailable: "下書きを取得できませんでした。" };
export function PersistentTextEditor({ client, artifactId, fieldLabels = {}, onUnauthorized }: {
  readonly client: TextClient; readonly artifactId: string; readonly fieldLabels?: Readonly<Record<string, string>>; readonly onUnauthorized?: () => void;
}) {
  const scope = JSON.stringify([client.scope, artifactId]);
  const current = useRef(scope); current.current = scope;
  const [record, setRecord] = useState<{ scope: string; document: TextDocument; text: string; versions: readonly TextVersion[]; snapshot: TextSnapshot | null } | null>(null);
  const [error, setError] = useState<{ scope: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const lock = useRef(false);
  const latest = useRef(record); latest.current = record;
  const controller = useRef<AbortController | null>(null);
  const unauthorized = useRef(onUnauthorized); unauthorized.current = onUnauthorized;
  const value = record?.scope === scope ? record : null;
  const fields = value === null ? null : decodeTextDraft(client.scope.featureId, value.text);
  const report = (reason: unknown) => {
    if (current.current !== scope) return;
    const code = reason instanceof TextClientError ? reason.code : "unavailable";
    setError({ scope, message: messages[code] });
    if (code === "unauthorized" || code === "forbidden" || code === "not_found") { setRecord(null); unauthorized.current?.(); }
  };
  useEffect(() => {
    const abort = new AbortController(); controller.current = abort;
    lock.current = false; setBusy(false); setError(null); setRecord(null);
    const load = async () => {
      try {
        const document = await client.createDraft(artifactId, crypto.randomUUID(), abort.signal);
        const versions = await client.versions(document.id, abort.signal);
        if (current.current === scope && !abort.signal.aborted) setRecord({ scope, document, text: document.text, versions, snapshot: null });
      } catch (reason) { if (!abort.signal.aborted && current.current === scope) report(reason); }
    };
    void load();
    return () => abort.abort();
  }, [scope, client, artifactId, attempt]);

  async function act(kind: "autosave" | "save" | "restore" | "share" | "copy" | "revoke", argument?: number | TextShareVisibility) {
    const initial = latest.current;
    const signal = controller.current?.signal;
    if (lock.current || initial?.scope !== scope || signal?.aborted) return;
    lock.current = true; setBusy(true); setError(null);
    try {
      let document = initial.document;
      let versions = initial.versions;
      let snapshot = initial.snapshot;
      if (kind === "autosave" || kind === "save" || kind === "share") {
        if (initial.text !== document.text || kind === "save") document = await client.save(document, initial.text, kind === "save", crypto.randomUUID(), signal);
      }
      if (kind === "restore" && typeof argument === "number") document = await client.restore(document, argument, crypto.randomUUID(), signal);
      if (kind === "share" && typeof argument === "string") snapshot = await client.share(document, argument, crypto.randomUUID(), signal);
      if (kind === "revoke" && snapshot !== null) snapshot = await client.revoke(snapshot.id, crypto.randomUUID(), undefined, signal);
      if (kind === "save") versions = await client.versions(document.id, signal);
      if (kind === "copy") {
        await client.draft(document.id, signal);
        if (current.current !== scope || signal?.aborted) return;
        const parsed = decodeTextDraft(client.scope.featureId, initial.text);
        if (parsed === null) throw new TextClientError("invalid");
        await navigator.clipboard.writeText(TEXT_FIELDS[client.scope.featureId].map((field) => (parsed as unknown as Record<string, string>)[field]).join("\n\n"));
      }
      if (current.current !== scope || signal?.aborted) return;
      setRecord((now) => now?.scope !== scope ? now : { ...now, document, versions, snapshot, text: kind === "restore" && now.text === initial.text ? document.text : now.text });
    } catch (reason) { if (!signal?.aborted && current.current === scope) report(reason); }
    finally { if (current.current === scope && !signal?.aborted) { lock.current = false; setBusy(false); } }
  }
  useEffect(() => {
    if (value === null || value.text === value.document.text || busy || error?.scope === scope) return;
    const timer = setTimeout(() => { void act("autosave"); }, 500);
    return () => clearTimeout(timer);
  }, [value, busy, error, scope]);
  const failed = error?.scope === scope;
  return <section className="shared-form-panel" aria-label="下書きの編集と保存">
    <h2>下書き</h2><p>人が内容を確認してから使ってください。</p>
    {failed ? <p role="alert">{error.message}</p> : null}
    {value !== null && fields !== null ? <>
      <p>下書き revision {value.document.revision}・保存した版 {value.versions.length}/20</p>
      {TEXT_FIELDS[client.scope.featureId].map((field) => <label className="shared-form__field" key={field}><span>{fieldLabels[field] ?? field}</span>
        <textarea value={(fields as unknown as Record<string, string>)[field]} disabled={Boolean(failed)} onChange={(event) => {
          const next = JSON.stringify({ ...fields, [field]: event.target.value });
          if (decodeTextDraft(client.scope.featureId, next) === null) return;
          setRecord((now) => now?.scope === scope ? { ...now, text: next } : now);
        }} /></label>)}
      <p role="status">{busy ? "保存内容を確認しています…" : value.text === value.document.text ? "下書きを保存しました。" : "下書きを保存します…"}</p>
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
