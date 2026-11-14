import {
  useDisplayedGardenChoice,
  useGardens,
  type GardenChoiceLocation,
} from "./garden-hooks.js";

type Gardens = ReturnType<typeof useGardens>;

export function usePlainGardenChoice(gardens: Gardens, location: GardenChoiceLocation) {
  const prepare = useDisplayedGardenChoice(gardens, gardens.state, location);
  return {
    chooseGarden(gardenId: string) {
      const selected = gardens.state.kind === "ready" ? gardens.state.selectedGardenId : "";
      if (gardenId === selected) return false;
      const choice = prepare(gardenId);
      return Boolean(choice?.isCurrent() && choice.commit());
    },
  };
}
