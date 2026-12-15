export interface TextRunLocation {
  readonly pathname: string;
  readonly search: string;
}

export function textRunNavigationDiscardsInput(current: TextRunLocation, next: TextRunLocation): boolean {
  if (current.pathname !== next.pathname) return true;
  const before = new URLSearchParams(current.search);
  const after = new URLSearchParams(next.search);
  return before.get("runId") !== after.get("runId") || before.get("organizationId") !== after.get("organizationId");
}

export function textRunAcceptedPush(acceptedRunId: string | null, current: TextRunLocation, next: TextRunLocation): boolean {
  return acceptedRunId !== null && current.pathname === next.pathname && new URLSearchParams(next.search).get("runId") === acceptedRunId;
}

export function textRunLeaveDiscardsInput(
  isPlannedRunPush: (current: TextRunLocation, next: TextRunLocation) => boolean,
  discardsInput: (current: TextRunLocation, next: TextRunLocation) => boolean,
) {
  return (current: TextRunLocation, next: TextRunLocation, historyAction: string): boolean => (
    !(historyAction === "PUSH" && isPlannedRunPush(current, next)) && discardsInput(current, next)
  );
}
