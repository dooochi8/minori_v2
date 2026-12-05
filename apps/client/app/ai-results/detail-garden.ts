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
    const onlyGarden = gardens.length === 1 ? gardens[0] : undefined;
    return onlyGarden === undefined ? { kind: "unspecified" } : { kind: "member", garden: onlyGarden };
  }
  const garden = gardens.find((candidate) => candidate.id === requestedOrganizationId);
  return garden === undefined ? { kind: "not_member" } : { kind: "member", garden };
}
