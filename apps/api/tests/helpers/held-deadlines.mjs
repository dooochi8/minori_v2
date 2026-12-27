export async function withDeadlinesHeld(t, run) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    return await run();
  } finally {
    t.mock.timers.reset();
  }
}
