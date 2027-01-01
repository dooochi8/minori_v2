import type { ReactNode } from "react";

export interface ComposeFieldBinding {
  readonly id: string;
  readonly error: { readonly message: string; readonly rejected: boolean } | null;
}

export interface ComposeControlProps {
  readonly id: string;
  readonly "aria-invalid"?: true;
  readonly "aria-describedby"?: string;
}

function errorIdOf(controlId: string): string {
  return `${controlId}-error`;
}

export function composeFieldParts(control: HTMLElement): readonly Element[] {
  return [control.closest("[data-compose-field]"), document.getElementById(errorIdOf(control.id))].filter((part) => part !== null);
}

export function ComposeField({ id, error, label, requirement, hint, noteId, className, children }: ComposeFieldBinding & {
  readonly label: string;
  readonly requirement?: "必須" | "任意";
  readonly hint?: string | undefined;
  readonly noteId?: string | undefined;
  readonly className?: string;
  readonly children: (control: ComposeControlProps) => ReactNode;
}) {
  const errorId = errorIdOf(id);
  const describedBy = [...(noteId === undefined ? [] : [noteId]), ...(error === null ? [] : [errorId])].join(" ");
  const control: ComposeControlProps = {
    id,
    ...(error?.rejected ? { "aria-invalid": true } : {}),
    ...(describedBy === "" ? {} : { "aria-describedby": describedBy }),
  };
  return (
    <div className={className === undefined ? "compose-field-frame" : `compose-field-frame ${className}`} data-compose-field="">
      <label className="compose-field" htmlFor={id}>
        <span>{label}{requirement === undefined ? null : <> <small>{requirement}</small></>}</span>
        {hint === undefined ? null : <em>{hint}</em>}
        {children(control)}
      </label>
      {error === null ? null : <p id={errorId} className="form-message form-message--error" role="alert">{error.message}</p>}
    </div>
  );
}
