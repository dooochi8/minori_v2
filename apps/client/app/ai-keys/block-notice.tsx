import type { Ref } from "react";
import { Link } from "react-router";

import type { AiKeyBlock, GardenRecheck } from "../garden-model";
import { AI_KEY_BLOCK_CLEARED, AI_KEY_RECHECK_BUTTON, AI_KEY_RECHECK_NOTES, AI_KEY_SETTINGS_PATH, aiKeyBlockCopy } from "./copy";
import "./styles.css";

export type AiKeyRecheck = "untried" | "checking" | GardenRecheck;

export function AiKeyBlockNotice({ block, recheck, onRecheck }: {
  readonly block: AiKeyBlock;
  readonly recheck: AiKeyRecheck;
  readonly onRecheck: () => void;
}) {
  const { title, message, link } = aiKeyBlockCopy[block];
  const checking = recheck === "checking";
  return (
    <div className="ai-key-block">
      <p role="status"><strong>{title}</strong>{message}</p>
      <div className="ai-key-actions">
        {link === null ? null : <Link to={AI_KEY_SETTINGS_PATH}>{link}</Link>}
        <button className="secondary-button" type="button" aria-disabled={checking} onClick={onRecheck}>{checking ? AI_KEY_RECHECK_BUTTON.checking : AI_KEY_RECHECK_BUTTON.idle}</button>
      </div>
      <p className="ai-key-block__recheck" role="status">{recheck === "updated" || recheck === "kept" ? AI_KEY_RECHECK_NOTES[recheck] : null}</p>
    </div>
  );
}

export function AiKeyBlockClearedNotice({ noticeRef }: { readonly noticeRef: Ref<HTMLParagraphElement> }) {
  return <p ref={noticeRef} className="form-message form-message--accepted" role="status" tabIndex={-1}>{AI_KEY_BLOCK_CLEARED}</p>;
}
