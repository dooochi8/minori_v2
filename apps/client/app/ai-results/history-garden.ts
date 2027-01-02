import { useLocation } from "react-router";

import { useDisplayedGardenChoice, type useGardens } from "../garden-hooks.js";
import { selectGarden, selectedGarden, type GardenState } from "../garden-model.js";
import { usePageParams } from "../platform/use-page-params.js";
import { aiRunHistoryPath } from "./paths.js";

export function useHistoryPath(shown: GardenState): string {
  const [params] = usePageParams();
  const gardenId = selectedGarden(shown)?.id ?? params.get("organizationId") ?? "";
  return gardenId === "" ? "/runs" : aiRunHistoryPath(gardenId);
}

export function useHistoryGarden(gardens: ReturnType<typeof useGardens>) {
  const [params, setParams] = usePageParams();
  const requestedId = params.get("organizationId") ?? "";
  const gardenState = selectGarden(gardens.state, requestedId);
  const prepare = useDisplayedGardenChoice(gardens, gardenState, useLocation());
  return {
    gardenState,
    notMember: requestedId !== "" && selectedGarden(gardenState)?.id !== requestedId,
    chooseGarden(gardenId: string) {
      const choice = prepare(gardenId);
      if (choice === null) return;
      setParams((previous) => {
        const next = new URLSearchParams(previous);
        next.delete("organizationId");
        return next;
      }, { scroll: "keep", replace: true });
      choice.commit();
    },
  };
}
