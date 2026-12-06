import type { GardenRole } from "./garden-model";

export const ROLE_LABELS: Readonly<Record<GardenRole, string>> = {
  owner: "園長（管理者）",
  admin: "副管理者",
  member: "職員",
};
