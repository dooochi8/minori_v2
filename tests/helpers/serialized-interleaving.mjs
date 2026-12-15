export function createSerializedInterleaving(scheduler) {
  const waiting = new Set();
  const running = new Set();
  let live = 0;
  let onQuiescent = null;
  const settle = () => {
    if (onQuiescent === null || waiting.size < live) return;
    const resolve = onQuiescent;
    onQuiescent = null;
    resolve();
  };
  const gate = (actor, label) => {
    if (!running.has(actor)) throw new Error(`${actor} は launch の外で D1 を呼んだ: ${label}`);
    if (waiting.has(actor)) throw new Error(`${actor} が D1 を同時に2つ呼んだ。1つずつ進める前提が崩れる: ${label}`);
    waiting.add(actor);
    const released = scheduler.schedule(Promise.resolve(), `${actor}: ${label}`, undefined, async (release) => {
      waiting.delete(actor);
      await release();
    });
    settle();
    return released;
  };
  const statement = (inner, actor, label) => ({
    inner,
    bind: (...values) => statement(inner.bind(...values), actor, label),
    first: async (...args) => { await gate(actor, label); return inner.first(...args); },
    all: async () => { await gate(actor, label); return inner.all(); },
    run: async () => { await gate(actor, label); return inner.run(); },
    raw: async (...args) => { await gate(actor, label); return inner.raw(...args); },
  });
  const database = (inner, actor) => ({
    prepare: (sql) => statement(inner.prepare(sql), actor, sql.replace(/\s+/gu, " ").slice(0, 60)),
    batch: async (statements) => {
      await gate(actor, `batch(${statements.length})`);
      return inner.batch(statements.map((item) => item.inner));
    },
  });
  const launch = async (actor, task) => {
    if (running.has(actor)) throw new Error(`${actor} を2回 launch した`);
    running.add(actor);
    live += 1;
    try {
      await gate(actor, "start");
      return await task();
    } finally {
      running.delete(actor);
      live -= 1;
      settle();
    }
  };
  const quiescent = () => new Promise((resolve) => { onQuiescent = resolve; settle(); });
  const drive = async (tasks) => {
    const settled = Promise.allSettled(tasks);
    await quiescent();
    while (live > 0) {
      await scheduler.waitNext(1);
      await quiescent();
    }
    const outcomes = await settled;
    const failure = outcomes.find((outcome) => outcome.status === "rejected");
    if (failure !== undefined) throw failure.reason;
    return outcomes.map((outcome) => outcome.value);
  };
  return { database, launch, drive };
}
