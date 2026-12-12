import { canManageAnyGarden, type GardenState } from "./garden-model";

const lastSettledByUser = new Map<string, boolean>();

export function showsManagementNavigation(userId: string, gardenState: GardenState): boolean {
  if (gardenState.kind === "loading" || gardenState.kind === "failed") {
    return lastSettledByUser.get(userId) ?? false;
  }
  const visible = canManageAnyGarden(gardenState);
  lastSettledByUser.set(userId, visible);
  return visible;
}
