export const AI_RUN_ACCEPTANCE = /\/api\/v1\/(?:organizations\/[^/]+\/ai-runs|ai-runs\/[^/]+\/regenerations)$/u;
export const AI_RUN_STATUS = /\/api\/v1\/ai-runs\/[^/]+$/u;

export async function holdRequests(page, { method, path }) {
  const held = Promise.withResolvers();
  const asked = Promise.withResolvers();
  const matches = (url) => path.test(url.pathname);
  await page.route(matches, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    asked.resolve();
    await held.promise;
    return route.continue();
  });
  return {
    asked: asked.promise,
    release: held.resolve,
    async dispose() {
      held.resolve();
      await page.unroute(matches);
    },
  };
}

export async function holdAcceptance(page) {
  const { release, dispose } = await holdRequests(page, { method: "POST", path: AI_RUN_ACCEPTANCE });
  const accepted = page.waitForResponse((response) => AI_RUN_ACCEPTANCE.test(new URL(response.url()).pathname) && response.request().method() === "POST");
  accepted.catch(() => undefined);
  return {
    async release() {
      release();
      return accepted;
    },
    dispose,
  };
}
