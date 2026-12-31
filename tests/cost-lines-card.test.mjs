import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { isOrganizationUsage } from "../packages/contracts/dist/index.js";
import { MinEvent, findAll, installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();
document.oninput = null;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { act, renderSignedInRoute, waitUntil } = await import("./helpers/garden-route.mjs");
const { default: Usage } = await import("../apps/client/dist/types/app/routes/usage.js");
const { changeCostLines, enteredCostLines } = await import("../apps/client/dist/types/app/usage/cost-lines.js");
const { fetchOrganizationUsage } = await import("../apps/client/dist/types/app/usage/model.js");

const GARDEN = "garden-1";
const LINES_PATH = `/api/v1/organizations/${GARDEN}/cost-lines`;
const DEFAULT_LINES = { warning_jpy: 1_000, stop_jpy: 3_000, version: 0, reached: null, image_reservation_jpy: 48 };

function organizations(role) {
  return { userId: "user-1", organizations: [{ id: GARDEN, name: "ひまわり園", slug: "himawari", role, suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } }] };
}

function usageWith(costLines, { settled = 900_000_000, held = 200_000_000 } = {}) {
  const usage = {
    user_id: "user-1", organization_id: GARDEN, period: "2026-12", as_of: "2026-12-05T13:00:00.000Z", data_state: "recorded",
    estimated_cost_jpy_micros: settled, unsettled_reservation_jpy_micros: held,
    balances: [{ user_id: null, feature_id: "nurie", unit: "provider_cost_jpy_micros", limit_amount: 5_000_000_000, held_amount: held, consumed_amount: settled, remaining_amount: 5_000_000_000 - held - settled }],
    cost_lines: costLines,
  };
  assert.ok(isOrganizationUsage(usage), "試験の入力は利用状況の契約を満たすこと");
  return usage;
}

async function openUsage({ role = "owner", url = "/usage", lines = DEFAULT_LINES, grow = (usage) => usage, answerChange = () => new Response("", { status: 500 }) } = {}) {
  const server = { lines, changes: [], usageReads: 0, usageDown: false, usageGate: undefined };
  const respond = async (path, init) => {
    if (path.includes(LINES_PATH)) {
      server.changes.push({ method: init.method, body: JSON.parse(init.body) });
      return answerChange(server);
    }
    if (path.includes(`/organizations/${GARDEN}/usage`)) {
      server.usageReads += 1;
      if (server.usageDown) return new Response("", { status: 503 });
      await server.usageGate;
      return Response.json(grow(usageWith(server.lines)));
    }
    return undefined;
  };
  const view = await renderSignedInRoute(Usage, url, organizations(role), (container) => container.textContent.includes("今月の利用額と、止める額"), { respond });
  assert.ok(view.ready, view.container.textContent.slice(0, 400));
  const text = () => view.container.textContent;
  const button = (label) => findAll(view.container, (node) => node.tagName === "BUTTON" && node.textContent === label)[0];
  const field = (id) => findAll(view.container, (node) => node.getAttribute("id") === id)[0];
  return {
    ...view, server, text, button, field,
    press: (label) => act(async () => { button(label).dispatchEvent(new MinEvent("click", { bubbles: true, cancelable: true })); }),
    enter: (id, value) => act(async () => {
      const input = field(id);
      input.value = value;
      input.dispatchEvent(new MinEvent("input", { bubbles: true }));
    }),
    submit: () => act(async () => {
      findAll(view.container, (node) => node.tagName === "FORM")[0].dispatchEvent(new MinEvent("submit", { bubbles: true, cancelable: true }));
    }),
  };
}

test("利用状況は、今月の利用額を処理中の分も足した見積もりとして出し、請求書の金額とは違いうると書く", async () => {
  const view = await openUsage();
  try {
    assert.match(view.text(), /今月の利用額（見積もり・処理中を含む）1,100 円/u);
    assert.match(view.text(), /知らせる額1,000 円/u);
    assert.match(view.text(), /止める額3,000 円/u);
    assert.match(view.text(), /AI事業者の請求書の金額とは違うことがあります。/u);
    assert.match(view.text(), /ぬりえとイラストは翌月1日（日本時間）まで作れません。文章のAppは止まりません/u);
  } finally {
    view.unmount();
  }
});

for (const [label, lines, shown] of [
  ["知らせる額に達した", { reached: "warning" }, "知らせる額に達しました。"], ["止める額に達した", { reached: "stop" }, "画像を止めています。"],
  ["止める額がちょうど1枚分の", { warning_jpy: 1, stop_jpy: 48, reached: "stop" }, "画像を止めています。"], ["止める額が1枚分より低い", { warning_jpy: 1, stop_jpy: 47, reached: "stop" }, "いまの額の設定では、画像を作れません。"],
]) {
  test(`${label}園の利用状況では「${shown}」と伝える`, async () => {
    const view = await openUsage({ lines: { ...DEFAULT_LINES, ...lines } });
    try {
      assert.ok(view.text().includes(shown));
    } finally {
      view.unmount();
    }
  });
}

const withCostLines = (usage, costLines) => ({ ...usage, cost_lines: { ...usage.cost_lines, ...costLines } });
const FROM_A_NEWER_RELEASE = "stage-from-a-newer-release";

test("この画面が知らない段階の園でも、額は出し、知っている段階のどれとも伝えず、額を変えられる", async () => {
  const view = await openUsage({
    grow: (usage) => withCostLines(usage, { reached: FROM_A_NEWER_RELEASE }),
    answerChange: (server) => {
      server.lines = { ...DEFAULT_LINES, stop_jpy: 5_000, version: 1 };
      return Response.json({ warning_jpy: 1_000, stop_jpy: 5_000, version: 1 });
    },
  });
  try {
    assert.match(view.text(), /今月の利用額（見積もり・処理中を含む）1,100 円知らせる額1,000 円止める額3,000 円/u);
    assert.doesNotMatch(view.text(), /知らせる額に達しました。|画像を止めています。|stage-from-a-newer-release/u);
    await view.press("額を変える");
    await view.enter("cost-lines-stop", "5000");
    await view.submit();
    assert.ok(await waitUntil(() => /止める額5,000 円/u.test(view.text())), view.text());
  } finally {
    view.unmount();
  }
});

test("この画面が知らない段階でも、止める額が画像1枚分より低いことは伝える", async () => {
  const view = await openUsage({
    lines: { ...DEFAULT_LINES, warning_jpy: 1, stop_jpy: 47 },
    grow: (usage) => withCostLines(usage, { reached: FROM_A_NEWER_RELEASE }),
  });
  try {
    assert.match(view.text(), /いまの額の設定では、画像を作れません。/u);
  } finally {
    view.unmount();
  }
});

test("利用状況の取得は、知っている段階をそのまま読み、知らない段階だけを落とし、壊れた値は使わない", async () => {
  const read = (costLines) => fetchOrganizationUsage(GARDEN, "user-1", new AbortController().signal, async () => Response.json({ ...usageWith(DEFAULT_LINES), cost_lines: costLines }));
  for (const reached of [null, "warning", "stop"]) {
    const lines = { ...DEFAULT_LINES, reached };
    assert.deepEqual(await read(lines), { kind: "ready", usage: usageWith(lines) }, String(reached));
  }
  assert.deepEqual(await read({ ...DEFAULT_LINES, reached: FROM_A_NEWER_RELEASE }), { kind: "ready", usage: usageWith(DEFAULT_LINES) });
  const unknown = { ...DEFAULT_LINES, reached: FROM_A_NEWER_RELEASE };
  for (const broken of [
    undefined, null, [], {}, ...[undefined, 1, true, "", " stop", "stop,warning", ["stop"], {}].map((reached) => ({ ...DEFAULT_LINES, reached })),
    { ...unknown, warning_jpy: "1000" }, { ...unknown, stop_jpy: 999 }, { ...unknown, version: undefined }, { ...unknown, version: -1 },
    { ...unknown, image_reservation_jpy: 0 }, { ...unknown, addedLater: 1 },
  ]) {
    assert.deepEqual(await read(broken), { kind: "invalid" }, JSON.stringify(broken));
  }
});

test("副管理者には額を変えるボタンを出さず、園長だけが変えられると伝える", async () => {
  const view = await openUsage({ role: "admin" });
  try {
    assert.equal(view.button("額を変える"), undefined);
    assert.match(view.text(), /額を変えられるのは園長（管理者）だけです。/u);
  } finally {
    view.unmount();
  }
});

test("園長が額を変えると、読んだ版を添えて送り、読み直した額と結果を出す", async () => {
  const view = await openUsage({
    lines: { ...DEFAULT_LINES, version: 4, reached: "stop" },
    answerChange: (server) => {
      server.lines = { warning_jpy: 2_000, stop_jpy: 5_000, version: 5, reached: null, image_reservation_jpy: 48 };
      return Response.json({ warning_jpy: 2_000, stop_jpy: 5_000, version: 5 });
    },
  });
  try {
    await view.press("額を変える");
    assert.equal(view.field("cost-lines-warning"), document.activeElement);
    await view.enter("cost-lines-warning", "２，０００");
    await view.enter("cost-lines-stop", "5,000");
    await view.submit();
    assert.ok(await waitUntil(() => /止める額5,000 円/u.test(view.text())), view.text());
    assert.deepEqual(view.server.changes, [{ method: "PUT", body: { warning_jpy: 2_000, stop_jpy: 5_000, expected_version: 4 } }]);
    assert.match(view.text(), /額を変えました。/u);
    assert.doesNotMatch(view.text(), /画像を止めています。/u);
    assert.equal(document.activeElement.textContent, "今月の利用額と、止める額");
    assert.equal(view.server.usageReads, 2);
  } finally {
    view.unmount();
  }
});

test("額の変更を送っている間にもう一度送信しても、変更の要求は1回だけ送る", async () => {
  let answer;
  const pending = new Promise((resolve) => { answer = resolve; });
  const view = await openUsage({ answerChange: () => pending });
  try {
    await view.press("額を変える");
    await view.enter("cost-lines-stop", "5000");
    await view.submit();
    assert.ok(await waitUntil(() => view.text().includes("変更しています…")), view.text());
    await view.submit();
    assert.equal(view.server.changes.length, 1);
    await act(async () => { answer(Response.json({ warning_jpy: 1_000, stop_jpy: 5_000, version: 1 })); });
    assert.ok(await waitUntil(() => /止める額5,000 円/u.test(view.text())), view.text());
    assert.equal(view.server.changes.length, 1);
  } finally {
    view.unmount();
  }
});

test("使えない額は送らずに欄を残し、やめると元の額に戻る", async () => {
  const view = await openUsage();
  try {
    await view.press("額を変える");
    assert.match(view.text(), /画像1枚は約48円で数え、止める額がこれより低いと画像は作れません。/u);
    for (const [warning, stop, faulty] of [["1000", "999", "stop"], ["0", "3000", "warning"], ["1000", "10001", "stop"], ["", "3000", "warning"], ["1000.5", "3000", "warning"], ["-1", "3000", "warning"], ["1000", "", "stop"]]) {
      await view.enter("cost-lines-warning", warning);
      await view.enter("cost-lines-stop", stop);
      await view.submit();
      assert.match(view.text(), /知らせる額を止める額以下にしてください。/u, `${warning}/${stop}`);
      assert.equal(view.field("cost-lines-stop").value, stop);
      assert.deepEqual(["warning", "stop"].filter((name) => view.field(`cost-lines-${name}`).getAttribute("aria-invalid") === "true"), [faulty], `${warning}/${stop}`);
      assert.equal(document.activeElement, view.field(`cost-lines-${faulty}`), `${warning}/${stop}`);
    }
    assert.deepEqual(view.server.changes, []);
    await view.press("やめる");
    assert.equal(view.field("cost-lines-stop"), undefined);
    await view.press("額を変える");
    assert.equal(view.field("cost-lines-stop").value, "3000");
  } finally {
    view.unmount();
  }
});

test("開いた後に額が変わっていたら、変えずにいまの額を読み直して伝える", async () => {
  const view = await openUsage({
    answerChange: (server) => {
      server.lines = { warning_jpy: 500, stop_jpy: 700, version: 1, reached: "stop", image_reservation_jpy: 48 };
      return Response.json({ code: "COST_LINES_CHANGED", message: "x" }, { status: 409 });
    },
  });
  try {
    await view.press("額を変える");
    await view.submit();
    assert.ok(await waitUntil(() => /止める額700 円/u.test(view.text())), view.text());
    assert.match(view.text(), /開いた後に、額が別の画面で変わりました。/u);
    assert.doesNotMatch(view.text(), /額を変えました。/u);
  } finally {
    view.unmount();
  }
});

test("一時的に変えられないときは、入力した額を残して伝える", async () => {
  const view = await openUsage({ answerChange: () => Response.json({ code: "COST_LINES_UNAVAILABLE", message: "x" }, { status: 503 }) });
  try {
    await view.press("額を変える");
    await view.enter("cost-lines-stop", "4000");
    await view.submit();
    assert.ok(await waitUntil(() => /いまは額を変更できませんでした。/u.test(view.text())));
    assert.equal(view.field("cost-lines-stop").value, "4000");
    assert.equal(view.server.usageReads, 1);
  } finally {
    view.unmount();
  }
});

test("変えた後の読み直しに失敗しても、変わったことと新しい額を残し、次の変更は新しい版で送る", async () => {
  const view = await openUsage({
    answerChange: (server) => {
      const { warning_jpy, stop_jpy, expected_version: version } = server.changes.at(-1).body;
      return Response.json({ warning_jpy, stop_jpy, version: version + 1 });
    },
  });
  try {
    view.server.usageDown = true;
    await view.press("額を変える");
    await view.enter("cost-lines-stop", "4000");
    await view.submit();
    assert.ok(await waitUntil(() => view.text().includes("最新の記録を取得できませんでした。")), view.text());
    assert.match(view.text(), /額を変えました。/u);
    assert.match(view.text(), /止める額4,000 円/u);
    await view.press("額を変える");
    assert.equal(view.field("cost-lines-stop").value, "4000");
    await view.submit();
    assert.deepEqual(view.server.changes.map(({ body }) => body.expected_version), [0, 1]);
  } finally {
    view.unmount();
  }
});

test("記録を読み直している間も入力を残し、失敗したら前の記録のまま伝え、額の変更は読み直しが終わるまで開けない", async () => {
  const view = await openUsage();
  try {
    await view.press("額を変える");
    await view.enter("cost-lines-stop", "4000");
    let open;
    view.server.usageGate = new Promise((resolve) => { open = resolve; });
    await view.press("最新の記録を取得");
    assert.equal(view.button("取得しています…").getAttribute("aria-disabled"), "true");
    await view.press("取得しています…");
    assert.equal(view.server.usageReads, 2);
    assert.equal(view.field("cost-lines-stop").value, "4000");
    await view.press("やめる");
    assert.notEqual(view.button("額を変える").getAttribute("disabled"), null);
    open();
    assert.ok(await waitUntil(() => view.button("最新の記録を取得") !== undefined));
    assert.equal(view.button("額を変える").getAttribute("disabled"), null);
    view.server.usageDown = true;
    await view.press("最新の記録を取得");
    assert.ok(await waitUntil(() => view.text().includes("前に取得した記録を表示しています。")), view.text());
    assert.match(view.text(), /止める額3,000 円/u);
    view.server.usageDown = false;
    await view.press("最新の記録を取得");
    assert.ok(await waitUntil(() => !view.text().includes("前に取得した記録を表示しています。")));
  } finally {
    view.unmount();
  }
});

test("案内から #cost-lines で開いたときだけ、額の見出しへフォーカスを移す", async () => {
  for (const [url, focused] of [["/usage#cost-lines", true], ["/usage", false]]) {
    const view = await openUsage({ url });
    try {
      assert.equal(document.activeElement?.textContent === "今月の利用額と、止める額", focused, url);
    } finally {
      view.unmount();
    }
  }
});

test("額の変更の応答は、読めた変更・ログイン切れ・同意待ち・結果不明を分ける", async () => {
  const change = (answer) => changeCostLines(GARDEN, { warning_jpy: 1, stop_jpy: 2, expected_version: 0 }, answer);
  const refusal = (code, status) => async () => Response.json({ code, message: "x" }, { status });
  assert.deepEqual(await change(async () => Response.json({ warning_jpy: 1, stop_jpy: 2, version: 1 })), { kind: "changed", lines: { warning_jpy: 1, stop_jpy: 2, version: 1 } });
  assert.deepEqual(await change(refusal("VERIFIED_SESSION_REQUIRED", 401)), { kind: "session_changed" });
  assert.deepEqual(await change(refusal("CONSENT_REQUIRED", 403)), { kind: "session_changed" });
  assert.deepEqual(await change(refusal("COST_LINES_OWNER_REQUIRED", 403)), { kind: "failed", reason: "COST_LINES_OWNER_REQUIRED" });
  const unknown = { kind: "failed", reason: "OUTCOME_UNKNOWN" };
  for (const answer of [
    async () => { throw new TypeError("offline"); }, async () => new Response("<html>", { status: 502 }), refusal("SOMETHING_NEW", 400), refusal("toString", 400),
    async () => Response.json({ warning_jpy: 3, stop_jpy: 2, version: 1 }), async () => new Response("x".repeat(5_000)),
  ]) assert.deepEqual(await change(answer), unknown);
});

test("額の入力は、全角・桁区切り・前後の空白を読み、整数の円だけを受け付ける", () => {
  assert.deepEqual(enteredCostLines(" １，０００ ", "3,000"), { warning_jpy: 1_000, stop_jpy: 3_000 });
  assert.deepEqual(enteredCostLines("1", "10000"), { warning_jpy: 1, stop_jpy: 10_000 });
  for (const text of ["1e3", "0x10", "千", "1 000", "1000円", "+1", "9999999"]) assert.equal(enteredCostLines(text, "10000"), null, text);
});
