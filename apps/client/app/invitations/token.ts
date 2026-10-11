const IDENTIFIER_CONTROL_MAX = 31;
export const INVITATION_TOKEN_MAX_LENGTH = 512;

function validToken(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > INVITATION_TOKEN_MAX_LENGTH ||
    value.trim() !== value
  ) return false;
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code <= IDENTIFIER_CONTROL_MAX || code === 127) return false;
  }
  return true;
}

/** Fragment only: token is never read from query, storage, or a returnTo value. */
export function readInvitationTokenFromFragment(hash: string): string | null {
  if (typeof hash !== "string" || !hash.startsWith("#") || hash.length === 1 || hash.length > INVITATION_TOKEN_MAX_LENGTH + 16) return null;
  const value = hash.slice(1);
  try {
    const token = new URLSearchParams(value).get("token");
    return validToken(token) ? token : null;
  } catch {
    return null;
  }
}

export function invitationNavigationStamp(
  pathname: string,
  search: string,
  historyKey: unknown,
): string {
  return JSON.stringify([pathname, search, historyKey]);
}

/**
 * replaceState drops the fragment and keeps the Router history key.
 * That same navigation is not a second, token-less link.
 */
export function shouldReadInvitationFragment(
  force: boolean,
  capturedStamp: string | null,
  stamp: string,
  hash: string,
): boolean {
  if (!force && capturedStamp === stamp && hash.length === 0) return false;
  return true;
}
