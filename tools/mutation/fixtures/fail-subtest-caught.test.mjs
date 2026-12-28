import test from "node:test";

test("子の失敗を握りつぶしても親の失敗になる", async (t) => {
  await t.test("子", () => {
    throw new Error("子の失敗");
  }).catch(() => {});
});
