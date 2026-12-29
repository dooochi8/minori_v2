import { useState } from "react";
import { CopyLabel } from "../copy-label.js";
import { JellyLabel } from "../jelly-label.js";
import { MANAGER_ROLES_LABEL } from "../role-labels";

import { PassingStatus } from "../passing-status";
import {
  textToCopy,
  type DraftVisibility,
  type FormDocument,
  type ShareSnapshot,
} from "./version-share";

export function VersionSharePanel({
  document,
  disabled,
  canRegenerate,
  snapshot,
  shareError,
  onEdit,
  onSave,
  onRestore,
  onShare,
  onRegenerate,
}: {
  readonly document: FormDocument;
  readonly disabled: boolean;
  readonly canRegenerate: boolean;
  readonly snapshot: ShareSnapshot | null;
  readonly shareError: string | null;
  readonly onEdit: (value: string) => void;
  readonly onSave: () => void;
  readonly onRestore: (id: number) => void;
  readonly onShare: (visibility: DraftVisibility) => void;
  readonly onRegenerate: () => void;
}) {
  const [visibility, setVisibility] = useState<DraftVisibility>("organization");
  const [copyResult, setCopyResult] = useState<{ readonly kind: "copied" | "failed"; readonly text: string } | null>(null);
  const copy = () => {
    setCopyResult(null);
    const text = textToCopy(document);
    const write = navigator.clipboard?.writeText(text);
    if (write === undefined) {
      setCopyResult({ kind: "failed", text });
      return;
    }
    void write.then(() => setCopyResult({ kind: "copied", text }), () => setCopyResult({ kind: "failed", text }));
  };
  const copiedCurrent = copyResult?.kind === "copied" && copyResult.text === textToCopy(document);

  return (
    <section className="shared-form-panel" aria-labelledby="shared-form-versions-title">
      <h2 id="shared-form-versions-title">編集と版</h2>
      <ul className="shared-form-originals">
        {document.originals.map((text, index) => (
          <li key={`${index}:${text}`}>AI原文 {index + 1}：{text}</li>
        ))}
      </ul>
      <label className="shared-form__field" htmlFor="shared-form-draft">
        <span>いまの下書き</span>
        <textarea
          id="shared-form-draft"
          value={document.current}
          disabled={disabled}
          onChange={(event) => onEdit(event.target.value)}
        />
      </label>
      <p>改訂 {document.revision}。自動保存は版を作りません。</p>
      <div className="shared-form-actions">
        <button type="button" disabled={disabled} onClick={onSave}><JellyLabel icon="keep">版として保存</JellyLabel></button>
        <button type="button" className="secondary-button" disabled={disabled} onClick={copy}><CopyLabel copied={copiedCurrent}>コピー</CopyLabel></button>
        <button type="button" className="secondary-button" disabled={disabled || !canRegenerate} onClick={onRegenerate}>再生成</button>
      </div>
      {copyResult !== null ? <p role="status"><PassingStatus occurrence={copyResult} passing={copyResult.kind === "copied"}>{copyResult.kind === "copied" ? "コピーしました" : "コピーできませんでした。下書きの文を選んでコピーしてください。"}</PassingStatus></p> : null}
      <p>保存した版 {document.versions.length}/20</p>
      {document.versions.length > 0 ? (
        <ul className="shared-form-versions">
          {document.versions.map((version) => (
            <li key={version.id}>
              <p className="shared-form-draft">{version.text}</p>
              <button type="button" className="secondary-button" disabled={disabled} onClick={() => onRestore(version.id)}>
                この版に戻す
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <fieldset className="shared-form-share" disabled={disabled}>
        <legend>共有する範囲</legend>
        <label>
          <input
            type="radio"
            name="shared-form-visibility"
            value="organization"
            checked={visibility === "organization"}
            onChange={() => setVisibility("organization")}
          />
          園の全員
        </label>
        <label>
          <input
            type="radio"
            name="shared-form-visibility"
            value="managers"
            checked={visibility === "managers"}
            onChange={() => setVisibility("managers")}
          />
          {MANAGER_ROLES_LABEL}
        </label>
        <button type="button" disabled={disabled} onClick={() => onShare(visibility)}><JellyLabel icon="share">共有する</JellyLabel></button>
      </fieldset>
      {shareError !== null ? <p className="form-message form-message--error" role="alert">{shareError}</p> : null}
      {snapshot !== null ? (
        <section aria-labelledby="shared-form-snapshot">
          <h3 id="shared-form-snapshot">共有した内容</h3>
          <p>{snapshot.visibility === "organization" ? "園の全員" : MANAGER_ROLES_LABEL}</p>
          <p className="shared-form-draft">{snapshot.text}</p>
          <p>共有した内容はここで固定します。会話、入力、プロンプトは含めていません。</p>
        </section>
      ) : null}
    </section>
  );
}
