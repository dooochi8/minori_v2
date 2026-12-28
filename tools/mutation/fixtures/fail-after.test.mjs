import test from "node:test";

test("後片付けの失敗も試験の失敗になる", (t) => {
  t.after(() => {
    throw new Error("後片付けの失敗");
  });
});
