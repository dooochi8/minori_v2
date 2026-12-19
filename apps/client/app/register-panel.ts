import type { SessionState } from "./app-shell-model";

export const REGISTER_PANEL_TITLE_ID = "panel-title";

export type RegisterAccount = { name: string; email: string };

export type RegisterPanel =
  | { kind: "checking" }
  | { kind: "form" }
  | { kind: "signed_in"; account: RegisterAccount }
  | { kind: "consent_pending" }
  | { kind: "deletion_pending" };

export function registerPanelFor(state: Exclude<SessionState, { kind: "update_required" }>): RegisterPanel {
  switch (state.kind) {
    case "restoring":
      return { kind: "checking" };
    case "authenticated":
      return {
        kind: "signed_in",
        account: { name: state.session.user.name, email: state.session.user.email },
      };
    case "consent_required":
      return { kind: "consent_pending" };
    case "deletion_pending":
      return { kind: "deletion_pending" };
    case "signed_out":
    case "error":
    case "cleanup_failed":
      return { kind: "form" };
  }
}

export function showsRegistrationIntro(panel: RegisterPanel): boolean {
  switch (panel.kind) {
    case "checking":
    case "form":
      return true;
    case "signed_in":
    case "consent_pending":
    case "deletion_pending":
      return false;
  }
}
