import { PassingStatus } from "./passing-status";

type CopyOutcome = { readonly kind: string };

export function ComposeCopyStatus<State extends CopyOutcome>({
  state,
  message,
}: {
  readonly state: State | null;
  readonly message: (state: State) => string | null;
}) {
  if (state === null) return null;
  return (
    <p className="compose-copy-status" role="status" aria-live="polite">
      <PassingStatus occurrence={state} passing={state.kind === "success"}>{message(state)}</PassingStatus>
    </p>
  );
}
