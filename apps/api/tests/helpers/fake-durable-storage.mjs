export function createDurableStorage() {
  const values = new Map();
  let alarm = null;
  return {
    alarm: () => alarm,
    clearAlarm: () => { alarm = null; },
    size: () => values.size,
    connect() {
      let connected = true;
      const access = async (operation) => {
        if (!connected) throw new Error("STALE_INSTANCE");
        return operation();
      };
      return {
        disconnect: () => { connected = false; },
        storage: {
          get: (key) => access(() => structuredClone(values.get(key))),
          put: (key, value) => access(() => { values.set(key, structuredClone(value)); }),
          setAlarm: (at) => access(() => { alarm = at; }),
          deleteAll: () => access(() => { values.clear(); alarm = null; }),
        },
      };
    },
  };
}
