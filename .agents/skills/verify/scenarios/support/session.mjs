export const SESSION_PATH = "/api/auth/get-session";

export function readSession(page) {
  return page.evaluate(async (sessionPath) => {
    const response = await fetch(sessionPath, { credentials: "same-origin", cache: "no-store" });
    return { httpStatus: response.status, status: (await response.json().catch(() => null))?.status ?? null };
  }, SESSION_PATH);
}
