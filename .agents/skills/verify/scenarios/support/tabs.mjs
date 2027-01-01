import { withCleanup } from "./cleanup.mjs";

function closeAfter(tab, work) {
  return withCleanup(() => work(tab), () => tab.close());
}

export async function withNewTab(context, work) {
  return closeAfter(await context.newPage(), async (tab) => {
    const result = await work(tab);
    await tab.goto("about:blank");
    return result;
  });
}

export async function withOpenedTab(context, open, work) {
  const [tab] = await Promise.all([context.waitForEvent("page"), open()]);
  return closeAfter(tab, work);
}
