export const AI_RUN_ACCEPTANCE = /\/api\/v1\/organizations\/[^/]+\/ai-runs$/u;

export async function holdAcceptance(page) {
  let release = () => undefined;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route(AI_RUN_ACCEPTANCE, async (route) => {
    if (route.request().method() === "POST") await held;
    return route.continue();
  });
  const accepted = page.waitForResponse((response) => AI_RUN_ACCEPTANCE.test(new URL(response.url()).pathname) && response.request().method() === "POST");
  accepted.catch(() => undefined);
  return {
    async release() {
      release();
      return accepted;
    },
    async dispose() {
      await page.unroute(AI_RUN_ACCEPTANCE);
    },
  };
}
