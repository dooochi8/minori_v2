import {
  useDisplayedGardenChoice,
  useGardens,
  type GardenChoiceLocation,
} from "../garden-hooks.js";
import { selectMailGarden } from "./generation-model.js";

type Gardens = ReturnType<typeof useGardens>;

export function useMailGardenChoice(
  gardens: Gardens,
  params: URLSearchParams,
  location: GardenChoiceLocation,
) {
  const gardenState = selectMailGarden(gardens.state, params);
  const prepare = useDisplayedGardenChoice(gardens, gardenState, location);
  return {
    gardenState,
    chooseGarden(gardenId: string) {
      const selected = gardenState.kind === "ready" ? gardenState.selectedGardenId : "";
      if (gardenId === selected) return false;
      const choice = prepare(gardenId);
      return Boolean(choice?.isCurrent() && choice.commit());
    },
  };
}
