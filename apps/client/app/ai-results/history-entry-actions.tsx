import { AI_RUN_HISTORY_TITLE_MAX_LENGTH } from "@minori/contracts";
import { useId, useState, type FormEvent, type KeyboardEvent } from "react";

import { featureLabel } from "./components";
import {
  failureMessage,
  type AiRunHistoryEntryChange,
  type AiRunHistoryEntryUpdateResult,
} from "./history-entry";
import type { AiRunHistoryItem } from "./model";
import "./history-entry.css";

export type ChangeHistoryEntry = (
  item: AiRunHistoryItem,
  change: AiRunHistoryEntryChange,
) => Promise<AiRunHistoryEntryUpdateResult>;

type EntryMode = "idle" | "editing" | "returning";

export function HistoryEntryActions({
  item,
  onChange,
}: {
  readonly item: AiRunHistoryItem;
  readonly onChange: ChangeHistoryEntry;
}) {
  const inputId = useId();
  const errorId = useId();
  const [mode, setMode] = useState<EntryMode>("idle");
  const [draft, setDraft] = useState(item.title ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = item.title ?? featureLabel(item.featureId);

  const submit = async (change: AiRunHistoryEntryChange) => {
    setPending(true);
    setError(null);
    const result = await onChange(item, change);
    setPending(false);
    if (result.kind === "ready") {
      setMode((current) => (current === "editing" ? "returning" : current));
      setDraft(result.item.title ?? "");
      return;
    }
    if (result.kind === "title_unavailable") setMode("returning");
    setError(failureMessage(result.kind));
  };

  const startRenaming = () => {
    setDraft(item.title ?? "");
    setError(null);
    setMode("editing");
  };

  const saveTitle = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submit({ title: draft });
  };

  const closeOnEscape = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key !== "Escape" || pending) return;
    event.preventDefault();
    setError(null);
    setMode("returning");
  };

  return (
    <div className="ai-history-entry">
      {mode === "editing" ? (
        <form className="ai-history-entry__rename" onSubmit={saveTitle} onKeyDown={closeOnEscape}>
          <label htmlFor={inputId}>{`タイトル（1〜${AI_RUN_HISTORY_TITLE_MAX_LENGTH}文字）`}</label>
          <input
            id={inputId}
            type="text"
            value={draft}
            autoComplete="off"
            autoFocus
            enterKeyHint="done"
            aria-invalid={error !== null}
            aria-describedby={error === null ? undefined : errorId}
            onChange={(event) => setDraft(event.target.value)}
          />
          <div className="ai-history-entry__buttons">
            <button type="submit" disabled={pending}>
              {pending ? "保存しています…" : "タイトルを保存"}
            </button>
            {item.title !== null ? (
              <button className="secondary-button" type="button" disabled={pending} onClick={() => void submit({ title: null })}>
                機能名に戻す
              </button>
            ) : null}
            <button className="secondary-button" type="button" disabled={pending} onClick={() => { setError(null); setMode("returning"); }}>
              やめる
            </button>
          </div>
        </form>
      ) : (
        <div className="ai-history-entry__buttons">
          {item.resultAvailable ? (
            <button
              className="secondary-button"
              type="button"
              disabled={pending}
              autoFocus={mode === "returning"}
              aria-label={`${name}のタイトルを変更`}
              onClick={startRenaming}
            >
              タイトルを変更
            </button>
          ) : null}
          <button
            className="secondary-button"
            type="button"
            disabled={pending}
            autoFocus={mode === "returning" && !item.resultAvailable}
            aria-label={item.pinned ? `${name}のピン留めを外す` : `${name}をピン留め`}
            onClick={() => void submit({ pinned: !item.pinned })}
          >
            {item.pinned ? "ピン留めを外す" : "ピン留め"}
          </button>
          <button
            className="secondary-button"
            type="button"
            disabled={pending}
            aria-label={item.archived ? `${name}をアーカイブから戻す` : `${name}をアーカイブ`}
            onClick={() => void submit({ archived: !item.archived })}
          >
            {item.archived ? "アーカイブから戻す" : "アーカイブ"}
          </button>
        </div>
      )}
      {!item.resultAvailable && item.status === "succeeded" && item.settlementStatus !== "not_started" ? (
        <p className="ai-history-entry__note">保持期間が過ぎた結果です。タイトルは付けられません。</p>
      ) : null}
      {error !== null ? <p id={errorId} className="ai-history-entry__error" role="alert">{error}</p> : null}
    </div>
  );
}
