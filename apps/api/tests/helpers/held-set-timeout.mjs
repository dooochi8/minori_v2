export async function withSetTimeoutHeld(t, run) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    return await run();
  } finally {
    t.mock.timers.reset();
  }
}
