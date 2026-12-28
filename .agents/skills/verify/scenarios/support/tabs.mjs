export async function withNewTab(context, work) {
  const tab = await context.newPage();
  try {
    return await work(tab);
  } finally {
    await tab.close();
  }
}
