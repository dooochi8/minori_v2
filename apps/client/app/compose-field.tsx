import type { ReactNode } from "react";

import type { PlacedComposeError } from "./compose-check";

const FRAME_CLASS = "compose-field-frame";

export interface ComposeControlProps {
  readonly id: string;
  readonly "aria-invalid"?: true;
  readonly "aria-describedby"?: string;
}

export function composeFieldFrame(control: HTMLElement): Element | null {
  return control.closest(`.${FRAME_CLASS}`);
}

export function ComposeField({ id, error, noteId, children }: {
  readonly id: string;
  readonly error: PlacedComposeError | null;
  readonly noteId?: string;
  readonly children: (control: ComposeControlProps) => ReactNode;
}) {
  const shown = error?.fieldId === id ? error : null;
  const errorId = `${id}-error`;
  const describedBy = [...(noteId === undefined ? [] : [noteId]), ...(shown === null ? [] : [errorId])].join(" ");
  const control: ComposeControlProps = {
    id,
    ...(shown?.fieldRejected ? { "aria-invalid": true } : {}),
    ...(describedBy === "" ? {} : { "aria-describedby": describedBy }),
  };
  return (
    <div className={FRAME_CLASS}>
      <label className="compose-field" htmlFor={id}>{children(control)}</label>
      {shown === null ? null : <p id={errorId} className="form-message form-message--error" role="alert">{shown.message}</p>}
    </div>
  );
}
