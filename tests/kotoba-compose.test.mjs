import assert from "node:assert/strict";
import test from "node:test";

import { kotobaCompose } from "../apps/client/dist/types/app/kotoba-compose/definition.js";

test("言葉変換の画面：入力欄で、子どもの名前を書かないように案内する", () => {
  assert.match(kotobaCompose.inputs.situation.hint, /子どもの名前は書かないでください。/u);
});
