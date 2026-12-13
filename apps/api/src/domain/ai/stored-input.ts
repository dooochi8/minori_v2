export function storedFeatureInput(inputJson: string): unknown {
  let stored: unknown;
  try {
    stored = JSON.parse(inputJson);
  } catch {
    return null;
  }
  return typeof stored === "object" && stored !== null && "input" in stored ? stored.input : null;
}
