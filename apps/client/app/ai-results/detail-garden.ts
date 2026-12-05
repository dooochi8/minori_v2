import type { GardenSummary } from "../garden-model";

export type RunDetailGarden =
  | Readonly<{ kind: "unspecified" }>
  | Readonly<{ kind: "not_member" }>
  | Readonly<{ kind: "member"; garden: GardenSummary }>;

export function resolveRunDetailGarden(
  gardens: readonly GardenSummary[],
  requestedOrganizationId: string,
): RunDetailGarden {
  if (requestedOrganizationId === "") {
    const [onlyGarden, ...others] = gardens;
    return onlyGarden !== undefined && others.length === 0
      ? { kind: "member", garden: onlyGarden }
      : { kind: "unspecified" };
  }
  const garden = gardens.find((candidate) => candidate.id === requestedOrganizationId);
  return garden === undefined ? { kind: "not_member" } : { kind: "member", garden };
}
