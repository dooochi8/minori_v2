import test from "node:test";

test("待っていない子の失敗も親の失敗になる", (t) => {
  t.test("子", async () => {
    throw new Error("子の失敗");
  });
});
