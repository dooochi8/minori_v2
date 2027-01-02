import { useLocation } from "react-router";

import { useDisplayedGardenChoice, type useGardens } from "../garden-hooks.js";
import { selectGarden, type GardenState } from "../garden-model.js";
import { usePageParams } from "../platform/use-page-params.js";

const GARDEN_PARAM = "organizationId";

function selectHistoryGarden(state: GardenState, requestedId: string | null): { readonly gardenState: GardenState; readonly notMember: boolean } {
  if (state.kind !== "ready" || requestedId === null || requestedId === "") return { gardenState: state, notMember: false };
  return state.gardens.some((garden) => garden.id === requestedId)
    ? { gardenState: selectGarden(state, requestedId), notMember: false }
    : { gardenState: state, notMember: true };
}

export function useHistoryGarden(gardens: ReturnType<typeof useGardens>) {
  const [params, setParams] = usePageParams();
  const { gardenState, notMember } = selectHistoryGarden(gardens.state, params.get(GARDEN_PARAM));
  const prepare = useDisplayedGardenChoice(gardens, gardenState, useLocation());
  return {
    gardenState,
    notMember,
    chooseGarden(gardenId: string) {
      const choice = prepare(gardenId);
      if (choice === null) return;
      setParams((previous) => {
        const next = new URLSearchParams(previous);
        next.delete(GARDEN_PARAM);
        return next;
      }, { scroll: "keep", replace: true });
      choice.commit();
    },
  };
}
