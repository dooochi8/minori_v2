export const AI_RUN_ACCEPTANCE = /\/api\/v1\/(?:organizations\/[^/]+\/ai-runs|ai-runs\/[^/]+\/regenerations)$/u;
export const AI_RUN_STATUS = /\/api\/v1\/ai-runs\/[^/]+$/u;

export async function holdRequests(page, { method, path, answer = (route) => route.continue() }) {
  const held = Promise.withResolvers();
  const matches = (url) => path.test(url.pathname);
  const passing = [];
  await page.route(matches, (route) => {
    if (route.request().method() !== method) return route.fallback();
    const passed = held.promise.then(() => answer(route));
    passing.push(passed);
    return passed;
  });
  const asked = page.waitForRequest((request) => request.method() === method && matches(new URL(request.url())));
  asked.catch(() => undefined);
  return {
    asked,
    release: held.resolve,
    async dispose() {
      held.resolve();
      await Promise.all(passing);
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
