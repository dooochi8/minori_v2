export async function withCleanup(work, cleanup) {
  let result;
  try {
    result = await work();
  } catch (failure) {
    await cleanup().catch(() => undefined);
    throw failure;
  }
  await cleanup();
  return result;
}
