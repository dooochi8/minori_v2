import type { TextShareVisibility } from "./text-generation.js";

export type RoleLabelKey = "owner" | "admin" | "member";

export const ROLE_LABELS: Readonly<Record<RoleLabelKey, string>> = {
  owner: "園長（管理者）",
  admin: "副管理者",
  member: "職員",
};

export const MANAGER_ROLES_LABEL = `${ROLE_LABELS.owner}と${ROLE_LABELS.admin}`;

export const SHARE_VISIBILITY_LABELS: Readonly<Record<TextShareVisibility, string>> = {
  organization: "園の全員",
  administrators: MANAGER_ROLES_LABEL,
};
