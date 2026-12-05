import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const route = await readFile(new URL("../apps/client/app/routes/usage.tsx", import.meta.url), "utf8");

const INTERNAL_WORDING = /Provider|台帳|補完|予約判断|予約予算|絶対上限|0とはみなし|0として表示せず|区別できません/u;

const between = (start, end) => {
  const from = route.indexOf(start);
  assert.notEqual(from, -1, start);
  const to = route.indexOf(end, from);
  assert.notEqual(to, -1, end);
  return route.slice(from, to);
};

test("記録がない月は、状態を1文で言い切り、次の操作としてAI Appへの導線を出す", () => {
  const empty = between('data_state === "not_recorded"', ") : (");
  assert.match(empty, /<h3 id="usage-empty-title">今月はまだ AI App が使われていません<\/h3>/u);
  assert.match(empty, /AI App を使うと、その月の利用枠と原価がここに表示されます。/u);
  assert.match(empty, /<Link className="secondary-button usage-empty-action" to="\/">AI App を選ぶ<\/Link>/u);
});

test("記録がない月も、利用量や原価を0として描かない", () => {
  const empty = between('data_state === "not_recorded"', ") : (");
  assert.doesNotMatch(empty, /formatUsageYen|toLocaleString|BalanceCard/u);
});

test("利用状況の文言に、内部の仕組みの言葉や区別できない事情の説明を出さない", () => {
  assert.doesNotMatch(route, INTERNAL_WORDING);
});

test("記録がある画面の金額は、利用者の言葉で使用済み・処理中・残りを分けて示す", () => {
  const card = between("function BalanceCard", "function UsagePanel");
  for (const label of ['"上限" : "利用枠"', '"確定した原価" : "使用済み"', ">処理中<", '"使える残り" : "残り"']) {
    assert.ok(card.includes(label), label);
  }
  assert.match(route, /<h2 id="usage-cost-title">原価<\/h2>/u);
  assert.match(route, /利用者への請求額ではありません/u);
});
