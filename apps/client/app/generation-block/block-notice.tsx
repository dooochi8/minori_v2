import type { Ref } from "react";
import { Link } from "react-router";

import type { GardenRecheck, GenerationBlock } from "../garden-model";
import { GENERATION_RECHECK_BUTTON, GENERATION_RECHECK_KEPT, generationBlockCopy, generationBlockLink } from "./copy";
import "./styles.css";

export type GenerationBlockRecheck = "untried" | "checking" | GardenRecheck;

export function GenerationBlockNotice({ block, recheck, onRecheck }: {
  readonly block: GenerationBlock;
  readonly recheck: GenerationBlockRecheck;
  readonly onRecheck: () => void;
}) {
  const { title, message, stillBlocked } = generationBlockCopy[block.stop][block.reader];
  const link = generationBlockLink(block);
  const checking = recheck === "checking";
  const notes = { untried: null, checking: null, updated: stillBlocked, kept: GENERATION_RECHECK_KEPT } as const;
  return (
    <div className="generation-block">
      <p role="status"><strong>{title}</strong>{message}</p>
      <div className="generation-block__actions">
        {link === null ? null : <Link to={link.path}>{link.label}</Link>}
        <button className="secondary-button" type="button" aria-disabled={checking} onClick={onRecheck}>{checking ? GENERATION_RECHECK_BUTTON.checking : GENERATION_RECHECK_BUTTON.idle}</button>
      </div>
      <p className="generation-block__recheck" role="status">{notes[recheck]}</p>
    </div>
  );
}

export function GenerationBlockClearedNotice({ block, noticeRef }: { readonly block: GenerationBlock; readonly noticeRef: Ref<HTMLParagraphElement> }) {
  return <p ref={noticeRef} className="form-message form-message--accepted" role="status" tabIndex={-1}>{generationBlockCopy[block.stop][block.reader].cleared}</p>;
}
