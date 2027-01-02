import { useId, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { decodeTextDraftFields, isTextFieldFeatureId, TEXT_FIELD_LABELS, TEXT_FIELDS, TEXT_FIXED_SECTIONS, TEXT_SHARE_VISIBILITIES, TEXT_SINGLE_LINE_INPUT_FIELDS, type TextDocument, type TextVersion, type TextShare, type TextShareVisibility, type TextFeatureId, type TextFieldFeatureId } from "@minori/contracts";
import { TextClientError, type TextClient } from "../text-generation/client.js";
import { useHandlerState } from "../platform/use-handler-state.js";
import { useKeyedLayoutSubscription } from "../platform/use-keyed-subscription.js";
import { useLatest } from "../platform/use-latest.js";
import { useScheduledTask } from "../platform/use-scheduled-task.js";
import { TextResultBody, TextResultSections } from "../text-result/components.js";
import { TERMS_CONSENT_REQUIRED_RELOAD_MESSAGE } from "../consent/required-copy.js";
import { CopyLabel } from "../copy-label.js";
import { JellyLabel } from "../jelly-label.js";
import { MANAGER_ROLES_LABEL } from "../role-labels.js";
import { markLeaveSaveFailed, takeLeaveSaveFailed } from "./leave-save-notice.js";
import { createTextEditorTarget, editBeforeReloadUnlessIn, editorDiscardsDraft, editorKeepsEditForReload, withEditBeforeReload, textEditorSeed, textEditorTextUnsaved, textEditorLoading, textEditorState, textEditorUnavailable, textEditorCopy, textEditorSections, type TextEditBeforeReload, type TextEditorTarget, type TextEditorSeed, type TextEditorState, type TextEditorOperation, type TextField } from "./persistent-editor-model.js";
export { replaceableTextEditor, textEditorOperating, textEditorUnsaved } from "./persistent-editor-model.js";
export type { TextEditorTarget, TextEditorSeed, TextEditorState, TextEditorOperation, TextField } from "./persistent-editor-model.js";

export function useTextEditorTarget<F extends TextFeatureId>(client: TextClient<F>, artifactId: string | null): TextEditorTarget<F> | null {
  return useMemo(() => artifactId === null ? null : createTextEditorTarget(client, artifactId), [client, artifactId]);
}
export type TextDraftCopyButton<F extends TextFeatureId> = (field: TextField<F>, label: ReactNode) => ReactNode;
export interface TextDraftBodyProps<F extends TextFeatureId> {
  readonly text: string;
  readonly disabled: boolean;
  readonly onText: (text: string | null) => void;
  readonly copyButton: TextDraftCopyButton<F>;
}
type CopiedMark = { readonly kind: "document" } | { readonly kind: "field"; readonly field: string };
function TextFieldsBody({ featureId, text, disabled, copyButton, copyFields, onField }: Omit<TextDraftBodyProps<TextFieldFeatureId>, "onText"> & {
  readonly featureId: TextFieldFeatureId; readonly copyFields: readonly string[]; readonly onField: (field: string, value: string) => void;
}) {
  const fieldIdPrefix = useId();
  const fields = decodeTextDraftFields(featureId, text);
  if (fields === null) return null;
  const labels: Readonly<Record<string, string>> = TEXT_FIELD_LABELS[featureId];
  const singleLineFields: readonly string[] = TEXT_SINGLE_LINE_INPUT_FIELDS[featureId];
  const fieldNames: readonly TextField<TextFieldFeatureId>[] = TEXT_FIELDS[featureId];
  return <>{fieldNames.map((field) => <div key={field} className="text-draft-editor__field">
    <div className="text-draft-editor__label"><label htmlFor={`${fieldIdPrefix}-${field}`}>{labels[field]}</label>
      {copyFields.includes(field) ? copyButton(field, labels[field]) : null}
    </div>
    <textarea id={`${fieldIdPrefix}-${field}`} {...(singleLineFields.includes(field) ? { rows: 1, className: "text-draft-editor__single-line" } : {})} value={fields[field]} disabled={disabled} onChange={(event) => onField(field, event.target.value)} />
  </div>)}</>;
}
const SHARE_BUTTON_LABELS: Readonly<Record<TextShareVisibility, string>> = { organization: "園内に共有", administrators: "管理者に共有" };
const messages = { conflict: "別の端末で下書きが更新されました。内容を確認してから再読込してください。", unauthorized: "ログインを確認してください。", consent_required: TERMS_CONSENT_REQUIRED_RELOAD_MESSAGE, forbidden: "この園の下書きを表示できません。", not_found: "下書きが見つからないか保存期限が過ぎています。", invalid: "下書きの内容を確認してください。", unknown: "保存結果を確認できません。再読込して確認してください。", unavailable: "下書きを取得できませんでした。" };
type TextDraftBody<F extends TextFeatureId> = ComponentType<TextDraftBodyProps<F>>;
type PersistentTextEditorProps<F extends TextFeatureId> = {
  readonly target: TextEditorTarget<F>; readonly initialDraft?: TextEditorSeed<NoInfer<F>>; readonly onChange?: (state: TextEditorState<NoInfer<F>>) => void;
  readonly copyFields?: readonly TextField<NoInfer<F>>[]; readonly onUnauthorized?: () => void;
  readonly body?: TextDraftBody<NoInfer<F>>;
};
type EditorAction =
  | { readonly kind: "autosave" | "save" | "revoke" }
  | { readonly kind: "restore"; readonly version: number }
  | { readonly kind: "share"; readonly visibility: TextShareVisibility }
  | { readonly kind: "copy"; readonly field?: string };
export function PersistentTextEditor<F extends TextFieldFeatureId>(props: PersistentTextEditorProps<F>): ReactNode;
export function PersistentTextEditor<F extends TextFeatureId>(props: PersistentTextEditorProps<F> & { readonly body: TextDraftBody<NoInfer<F>> }): ReactNode;
export function PersistentTextEditor<F extends TextFeatureId>({ target, initialDraft, onChange, copyFields = [], onUnauthorized, body: Body }: PersistentTextEditorProps<F>) {
  const { client, artifactId } = target;
  const featureId = client.scope.featureId;
  type EditorRecord = { target: TextEditorTarget<F>; document: TextDocument; text: string; invalidBase: string | null; versions: readonly TextVersion[]; snapshot: TextShare | null };
  const pendingInvalid = (record: EditorRecord) => record.invalidBase === record.text;
  const [record, setRecord] = useState<EditorRecord | null>(null);
  const [error, setError] = useState<{ target: TextEditorTarget<F>; message: string } | null>(null);
  const [copyError, setCopyError] = useState<{ target: TextEditorTarget<F>; message: string } | null>(null);
  const [copied, setCopied] = useState<{ target: TextEditorTarget<F>; mark: CopiedMark } | null>(null);
  const editBeforeReload = useHandlerState<TextEditBeforeReload<F> | null>(null);
  const [busy, setBusy] = useState(false);
  const [leaveSaveNotice, setLeaveSaveNotice] = useState<{ target: TextEditorTarget<F> } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [opened, setOpened] = useState(() => ({ target, attempt, sessionKey: crypto.randomUUID() }));
  if (opened.target !== target || opened.attempt !== attempt) {
    setOpened({ target, attempt, sessionKey: crypto.randomUUID() });
    setBusy(false); setError(null); setCopyError(null); setCopied(null); setRecord(null); setLeaveSaveNotice(null);
  }
  const latest = useRef<EditorRecord | null>(null);
  type EditorSession = { target: TextEditorTarget<F>; state: TextEditorState<F>; controller: AbortController; operation: { kind: TextEditorOperation } | null; failed: boolean };
  const session = useRef<EditorSession | null>(null);
  const callbacks = useLatest({ onChange, onUnauthorized });
  const seed = useLatest(initialDraft);
  const value = record?.target === target ? record : null;
  const textDirty = value !== null && textEditorTextUnsaved(target, value.document, value.text);
  const invalid = value !== null && pendingInvalid(value);
  const dirty = textDirty || invalid;
  function isCurrent(owner: EditorSession) {
    return session.current === owner && !owner.controller.signal.aborted;
  }
  function notify(owner: EditorSession, state: TextEditorState<F>) {
    owner.state = withEditBeforeReload(state, editBeforeReload.latest.current);
    callbacks.current.onChange?.(owner.state);
  }
  function publish(owner: EditorSession, next: EditorRecord) {
    if (!isCurrent(owner) || owner.failed) return;
    latest.current = next; setRecord(next);
    editBeforeReload.set(editBeforeReloadUnlessIn(next.document.text, editBeforeReload.latest.current, owner.target));
    notify(owner, textEditorState(owner.target, next.document, next.text, owner.operation?.kind ?? null, pendingInvalid(next)));
  }
  function report(owner: EditorSession, reason: unknown) {
    if (!isCurrent(owner)) return;
    owner.failed = true;
    const code = reason instanceof TextClientError
      ? reason.code === "unavailable" && reason.mutationMayHaveCommitted ? "unknown" : reason.code
      : "unavailable";
    setError({ target: owner.target, message: messages[code] });
    const unsaved = latest.current;
    if (editorKeepsEditForReload(code) && unsaved?.target === owner.target && textEditorTextUnsaved(owner.target, unsaved.document, unsaved.text)) editBeforeReload.set({ target: owner.target, text: unsaved.text });
    notify(owner, textEditorUnavailable(owner.state));
    if (editorDiscardsDraft(code)) {
      latest.current = null; setRecord(null); callbacks.current.onUnauthorized?.();
    }
  }
  const { sessionKey } = opened;
  useKeyedLayoutSubscription(sessionKey, (signal) => {
    const openKey = sessionKey;
    const owner: EditorSession = { target, state: textEditorLoading(target), controller: new AbortController(), operation: null, failed: false };
    session.current = owner; latest.current = null;
    if (takeLeaveSaveFailed(client.scope, artifactId)) setLeaveSaveNotice({ target });
    notify(owner, owner.state);
    const load = async () => {
      try {
        const initialText = textEditorSeed(target, seed.current);
        const document = await client.createDraft(artifactId, openKey, owner.controller.signal, initialText);
        if (!isCurrent(owner)) return;
        const versions = await client.versions(document.id, owner.controller.signal);
        publish(owner, { target, document, text: document.text, invalidBase: null, versions, snapshot: null });
      } catch (reason) { report(owner, reason); }
    };
    void load();
    signal.addEventListener("abort", () => {
      owner.controller.abort();
      if (session.current === owner) session.current = null;
      // 画面離脱・対象切替の直前の入力は自動保存の待ち時間内でも保存する。結果は表示できないため最善努力に留める。
      const unsaved = latest.current;
      if (!owner.failed && unsaved?.target === owner.target && textEditorTextUnsaved(owner.target, unsaved.document, unsaved.text)) {
        void client.save(unsaved.document, unsaved.text, false, crypto.randomUUID()).catch(() => {
          markLeaveSaveFailed(client.scope, owner.target.artifactId);
        });
      }
    }, { once: true });
  });

  async function act(action: EditorAction) {
    const { kind } = action;
    const owner = session.current;
    const initial = latest.current;
    if (owner === null || !isCurrent(owner) || owner.failed || owner.operation !== null || initial?.target !== target) return;
    const operation = { kind };
    const signal = owner.controller.signal;
    owner.operation = operation; setBusy(true); setError(null);
    if (kind === "copy" || kind === "restore") setCopied(null);
    if (kind === "copy") setCopyError(null);
    publish(owner, initial);
    const currentOperation = () => isCurrent(owner) && owner.operation === operation;
    try {
      if (!currentOperation()) return;
      let document = initial.document;
      let versions = initial.versions;
      let snapshot = initial.snapshot;
      if (kind === "autosave" || kind === "save" || kind === "share") {
        if (textEditorTextUnsaved(target, document, initial.text) || kind === "save") document = await client.save(document, initial.text, kind === "save", crypto.randomUUID(), signal);
      }
      if (!currentOperation()) return;
      if (action.kind === "restore") document = await client.restore(document, action.version, crypto.randomUUID(), signal);
      if (!currentOperation()) return;
      if (action.kind === "share") snapshot = await client.share(document, action.visibility, crypto.randomUUID(), signal);
      if (!currentOperation()) return;
      if (kind === "revoke" && snapshot !== null) snapshot = await client.revoke(snapshot.id, crypto.randomUUID(), undefined, signal);
      if (!currentOperation()) return;
      if (kind === "save") versions = await client.versions(document.id, signal);
      if (!currentOperation()) return;
      if (action.kind === "copy") {
        await client.draft(document.id, signal);
        const now = latest.current;
        if (!currentOperation() || now?.target !== target) return;
        // 認可待ち中の追加入力も、同じ対象の現在値からコピーする。
        const text = textEditorCopy(client.scope.featureId, now.text, action.field);
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          if (currentOperation()) setCopyError({ target, message: "コピーできませんでした。本文を選択してコピーしてください。" });
          return;
        }
        void client.recordCopy(document.artifact_id);
        if (currentOperation()) setCopied({ target, mark: action.field === undefined ? { kind: "document" } : { kind: "field", field: action.field } });
      }
      const now = latest.current;
      if (!currentOperation() || now?.target !== target) return;
      const untouched = now.text === initial.text && !pendingInvalid(now);
      latest.current = { ...now, document, versions, snapshot, text: kind === "restore" && untouched ? document.text : now.text };
    } catch (reason) { if (currentOperation()) report(owner, reason); }
    finally {
      if (currentOperation()) {
        owner.operation = null; setBusy(false);
        const now = latest.current;
        if (!owner.failed && now?.target === target) publish(owner, now);
      }
    }
  }
  function reload() {
    const owner = session.current;
    if (owner !== null && isCurrent(owner)) {
      owner.controller.abort(); session.current = null;
      notify(owner, textEditorUnavailable(owner.state));
    }
    setAttempt((n) => n + 1);
  }
  const failed = error?.target === target;
  useScheduledTask(value === null || !textDirty || invalid || busy || failed ? null : value, 500, () => { void act({ kind: "autosave" }); });
  const shownEditBeforeReload = failed || value === null ? null : editBeforeReloadUnlessIn(value.text, editBeforeReload.value, target);
  function settleEditBeforeReload(choice: "apply" | "discard") {
    const now = latest.current;
    const owner = session.current;
    const edit = editBeforeReload.latest.current;
    if (edit === null || now === null || owner === null || owner.failed || owner.operation !== null) return;
    editBeforeReload.set(null);
    if (choice === "discard") { publish(owner, now); return; }
    setCopied(null);
    publish(owner, { ...now, text: edit.text, invalidBase: null });
  }
  function editText(text: string | null) {
    const now = latest.current;
    const owner = session.current;
    if (now?.target !== target || owner === null || !isCurrent(owner) || owner.failed) return;
    setCopied(null);
    publish(owner, text === null ? { ...now, invalidBase: now.text } : { ...now, text, invalidBase: null });
  }
  function editField(field: string, fieldValue: string) {
    const now = latest.current;
    if (now?.target !== target || !isTextFieldFeatureId(featureId)) return;
    const currentFields = decodeTextDraftFields(featureId, now.text);
    if (currentFields === null) return;
    const text = JSON.stringify({ ...currentFields, [field]: fieldValue });
    if (decodeTextDraftFields(featureId, text) !== null) editText(text);
  }
  const loading = value === null && !failed;
  const fixedSection = isTextFieldFeatureId(featureId) ? TEXT_FIXED_SECTIONS[featureId] : null;
  const fixedText = fixedSection === null ? null : <div className="text-draft-editor__field"><TextResultSections sections={[fixedSection]} /></div>;
  const shareVisibilities = TEXT_SHARE_VISIBILITIES[featureId];
  const actionDisabled = busy || Boolean(failed) || invalid;
  const copiedMark = copied?.target === target ? copied.mark : null;
  const copyButton = (field: string, label: ReactNode) => <button className="compose-copy compose-copy--field" type="button" disabled={actionDisabled} onClick={() => { void act({ kind: "copy", field }); }}><CopyLabel copied={copiedMark?.kind === "field" && copiedMark.field === field}>{label}をコピー</CopyLabel></button>;
  return <section className="text-draft-editor" aria-label="下書きの編集と保存" data-loading={loading || undefined}>
    <h2>下書き</h2><p>人が内容を確認してから使ってください。</p>
    {failed ? <p role="alert">{error.message}</p> : copyError?.target === target ? <p role="alert">{copyError.message}</p> : null}
    {leaveSaveNotice?.target === target ? <p role="status">前回、画面を離れる直前の編集を保存できなかった可能性があります。内容を確認してください。</p> : null}
    {value === null ? fixedText : null}
    {value !== null ? <>
      <p>下書き 改訂 {value.document.revision}・保存した版 {value.versions.length}/20</p>
      {Body !== undefined ? <Body text={value.text} disabled={Boolean(failed)} copyButton={copyButton} onText={editText} />
        : isTextFieldFeatureId(featureId) ? <TextFieldsBody featureId={featureId} copyFields={copyFields} text={value.text} disabled={Boolean(failed)} copyButton={copyButton} onField={editField} /> : null}
      {fixedText}
      {shownEditBeforeReload !== null ? <section className="text-draft-editor__group" aria-label="再読込前の未保存の編集"><p role="alert">再読込前の未保存の編集を残しています。最新の下書きと比べて、反映するか破棄してください。</p>
        <TextResultSections sections={textEditorSections(client.scope.featureId, shownEditBeforeReload.text).map((section) => section.value.trim() === "" ? { ...section, value: "（空）" } : section)} />
        <div className="text-draft-editor__actions"><button className="compose-copy" type="button" disabled={busy} onClick={() => settleEditBeforeReload("apply")}>この編集で上書き</button><button className="compose-copy" type="button" disabled={busy} onClick={() => settleEditBeforeReload("discard")}>破棄</button></div></section> : null}
      <p role="status">{busy ? "保存内容を確認しています…" : invalid ? "保存できない内容があるため、まだ保存していません。" : dirty ? "下書きを保存します…" : "下書きを保存しました。"}</p>
      <div className="text-draft-editor__actions">
        <button className="compose-copy" type="button" disabled={actionDisabled} onClick={() => { void act({ kind: "save" }); }}><JellyLabel icon="keep">版を保存</JellyLabel></button>
        <button className="compose-copy" type="button" disabled={actionDisabled} onClick={() => { void act({ kind: "copy" }); }}><CopyLabel copied={copiedMark?.kind === "document"}>コピー</CopyLabel></button>
        {shareVisibilities.map((visibility) => <button key={visibility} className="compose-copy" type="button" disabled={actionDisabled} onClick={() => { void act({ kind: "share", visibility }); }}><JellyLabel icon="share">{SHARE_BUTTON_LABELS[visibility]}</JellyLabel></button>)}
      </div>
      {shareVisibilities.includes("organization") ? null : <p>共有した内容を見られるのは、{MANAGER_ROLES_LABEL}、共有した本人だけです。</p>}
      {value.versions.length > 0 ? <ul className="text-draft-editor__versions">{value.versions.map((version) => <li key={version.version}>保存版 {version.version} <button className="compose-copy" type="button" disabled={actionDisabled} onClick={() => { void act({ kind: "restore", version: version.version }); }}>この版に戻す</button></li>)}</ul> : null}
      {value.snapshot?.status === "active" && value.snapshot.content !== null ? <section className="text-draft-editor__group" aria-label="共有snapshot"><p>共有しました。下書きを変更しても共有した内容は変わりません。</p><TextResultBody featureId={client.scope.featureId} content={value.snapshot.content} /><button className="compose-copy" type="button" disabled={busy || Boolean(failed)} onClick={() => { void act({ kind: "revoke" }); }}>共有を解除</button></section> : null}
    </> : loading ? <p role="status">下書きを取得しています…</p> : null}
    {failed ? <button className="compose-copy" type="button" onClick={reload}>保存内容を再読込</button> : null}
  </section>;
}
