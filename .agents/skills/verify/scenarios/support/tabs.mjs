async function closeAfter(tab, work) {
  let result;
  try {
    result = await work(tab);
  } catch (failure) {
    await tab.close().catch(() => undefined);
    throw failure;
  }
  await tab.close();
  return result;
}

export async function withNewTab(context, work) {
  return closeAfter(await context.newPage(), work);
}

export async function withOpenedTab(context, open, work) {
  const [tab] = await Promise.all([context.waitForEvent("page"), open()]);
  return closeAfter(tab, work);
}
