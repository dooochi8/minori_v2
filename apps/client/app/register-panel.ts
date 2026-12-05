import type { SessionState } from "./app-shell-model";

export type RegisterPanel =
  | { kind: "checking" }
  | { kind: "form" }
  | { kind: "signed_in"; account: { name: string; email: string } | null };

export function registerPanelFor(state: SessionState): RegisterPanel {
  switch (state.kind) {
    case "restoring":
      return { kind: "checking" };
    case "authenticated":
      return {
        kind: "signed_in",
        account: { name: state.session.user.name, email: state.session.user.email },
      };
    case "consent_required":
      return { kind: "signed_in", account: null };
    case "signed_out":
    case "error":
    case "cleanup_failed":
      return { kind: "form" };
  }
}
