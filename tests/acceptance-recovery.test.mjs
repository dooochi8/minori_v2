import assert from "node:assert/strict";
import test from "node:test";

import { GARDEN, json } from "./helpers/text-app-server.mjs";
import { KEEPS_WRITING, UNCONFIRMED } from "./helpers/unconfirmed-endings.mjs";

const { act, brokenStorage, button, byId, contracts, editorSaved, findAll, messages, open, passInputCheck, press, sent, type, waitUntil } = await import("./helpers/text-compose-screen.mjs");
const { ALL_APPS, generate } = await import("./helpers/all-app-screens.mjs");
const { ACCEPTANCE_RECOVERY } = await import("../apps/client/dist/types/app/acceptance-recovery/table.js");

const CONFIRM = "受付状況を確認";
const RELEASE = "受付不明を解除";
const RECHECK_RUN = "状態を再確認";
const OPERATIONS = {
  confirm: (view) => pressable(button(view.container, CONFIRM)),
  release: (view) => pressable(button(view.container, RELEASE)),
  recheck_run: (view) => pressable(button(view.container, RECHECK_RUN)),
  open_history: ({ container }) => findAll(container, (node) => node.tagName === "A" && node.textContent === "AI結果の履歴を開く").length > 0,
  generate: ({ container }, app) => pressable(button(container, app.generate)),
};
const IMAGE_ENDINGS = {
  "受付状態の食い違い（409）": "acceptance_conflict",
  "内容の誤り（400）": null,
  "サーバーの失敗（503）": "acceptance_unknown",
  "送信の切断": "acceptance_unknown",
  "規約の再同意待ち（403）": null,
};

const pressable = (element) => element !== undefined && element.getAttribute("disabled") === null;
const says = ({ container }, text) => container.textContent.includes(text);
const reach = async (view, condition, message = "") => assert.equal(await waitUntil(condition), true, `${message}\n${view.container.textContent.slice(0, 900)}`);
const offered = (view, app) => Object.keys(OPERATIONS).filter((operation) => OPERATIONS[operation](view, app));
const offers = (row) => Object.keys(OPERATIONS).filter((operation) => row.operations.includes(operation));
const posts = ({ server }) => sent(server, /\/ai-runs$|regenerations$/u);

function assertInputsKept({ container }, app) {
  for (const [id, value] of Object.entries(app.inputs)) assert.equal(byId(container, id).value, value, `${id} が残る`);
}

function onScreen(name, app, options, run) {
  test(`${app.featureId}：${name}`, async () => {
    const view = await open(app, options);
    try { await run(view); } finally { view.unmount(); }
  });
}

async function assertInputsBlank(container, app) {
  for (const [id, value] of Object.entries(app.inputs)) {
    const field = byId(container, id);
    assert.equal(field.value, "", `${id} は空になる`);
    if (field.tagName === "SELECT") await type(field, value);
  }
}

async function send(view, app) {
  await reach(view, () => button(view.container, app.generate) !== undefined, "生成できる状態になるはず");
  await passInputCheck(view, app);
  await generate(view, app);
}

async function loseAcceptance(view, app) {
  view.server.acceptRun = () => { throw new TypeError("network"); };
  await send(view, app);
  await reach(view, () => button(view.container, CONFIRM) !== undefined, "受付を確かめるボタンが出るはず");
}

async function release(view, app) {
  await press(button(view.container, RELEASE));
  assert.equal(says(view, "次の生成で重複して実行されることがあります。"), true, "重複の可能性を伝えてから解除する");
  await press(button(view.container, "解除する"));
  assert.equal(document.activeElement.id, `${app.featureId}-generate-title`, "次に使う生成の欄へフォーカスを移す");
}

test("回復の表と、ここで確かめる画面は、契約にある生成フォームの全 App をそろえる", () => {
  const ids = contracts.CORE6_FEATURES.filter(({ id }) => contracts.isAiRunFeatureId(id)).map(({ id }) => id).sort();
  assert.deepEqual(Object.keys(ACCEPTANCE_RECOVERY).sort(), ids);
  assert.deepEqual(Object.keys(ALL_APPS).sort(), ids);
});

test("表の例外は、ほかの App にある操作のうち、ないものを並べる", () => {
  for (const [featureId, policy] of Object.entries(ACCEPTANCE_RECOVERY)) {
    const operations = new Set(Object.values(policy.rows).flatMap((row) => row.operations));
    assert.deepEqual(["confirm", "release"].filter((operation) => !operations.has(operation)), policy.kind === "exception" ? policy.without : [], featureId);
  }
});

for (const app of Object.values(ALL_APPS)) {
  const policy = ACCEPTANCE_RECOVERY[app.featureId];

  if (policy.kind === "confirm_then_release") {
    const { rows } = policy;

    for (const [ending, { answer, next }] of Object.entries(UNCONFIRMED)) {
      onScreen(`受付の確かめ直しが${ending}に終わっても、入力を残し、解除すればもう一度生成できる`, app, {}, async (view) => {
        const { container, server } = view;
        await loseAcceptance(view, app);
        assert.deepEqual(offered(view, app), offers(rows.unasked), "一度も確かめないうちは、重複しうる解除を出さない");
        assert.equal(says(view, rows.unasked.message), true);
        assert.equal(says(view, KEEPS_WRITING), true, "確かめる前から、残っていることと失われる条件を伝える");
        server.intercept = answer;
        await press(button(container, CONFIRM));
        await reach(view, () => says(view, next), "次に押すボタンを伝えるはず");
        assert.equal(document.activeElement.textContent.endsWith(next), true, "確かめた結果へフォーカスを移す");
        assert.equal(says(view, KEEPS_WRITING), true);
        assert.deepEqual(offered(view, app), offers(rows.conflict));
        assertInputsKept(view, app);
        server.intercept = null;
        server.acceptRun = null;
        await release(view, app);
        assertInputsKept(view, app);
        if (app.confirmsEverySend) await passInputCheck(view, app);
        await generate(view, app);
        await reach(view, () => editorSaved(container), "解除したら生成できるはず");
        const keys = posts(view).map(({ key }) => key);
        assert.equal(new Set(keys).size, 2, "解除したあとの生成だけが新しい依頼になる");
        assert.notEqual(keys.at(-1), keys[0]);
      });
    }

    onScreen("受付を確かめ直しているあいだは回復の操作を出さず、受け付けられていれば同じ依頼の結果を開く", app, {}, async (view) => {
      await loseAcceptance(view, app);
      let answer;
      const answering = new Promise((resolve) => { answer = resolve; });
      view.server.acceptRun = () => answering;
      await press(button(view.container, CONFIRM), 2);
      assert.deepEqual(offered(view, app), offers(rows.confirming));
      await act(async () => { answer(null); });
      await reach(view, () => editorSaved(view.container), "結果を開くはず");
      const [first, ...again] = posts(view);
      assert.deepEqual(again.map(({ key, body }) => ({ key, body })), [{ key: first.key, body: first.body }]);
    });

    onScreen("送信した本文が残っていなければ解除だけを出し、端末から消せないときは解除せずに理由を出す", app, { pendingKey: "前の依頼", ready: (container) => button(container, RELEASE) !== undefined }, async (view) => {
      const { container } = view;
      assert.deepEqual(offered(view, app), offers(rows.body_lost));
      for (const note of rows.body_lost.notes) assert.equal(says(view, note), true);
      await press(button(container, RELEASE));
      const restore = brokenStorage("removeItem");
      try { await press(button(container, "解除する")); } finally { restore(); }
      const failure = "受付不明の情報を解除できませんでした。ブラウザの保存設定を確認してください。解除前の状態を保持しています。";
      assert.equal(messages(container, "alert").includes(failure), true);
      await press(button(container, "解除せず戻る"));
      await release(view, app);
      assert.equal(says(view, failure), false);
      assert.deepEqual(offered(view, app), []);
    });
  } else {
    for (const [ending, situation] of Object.entries(IMAGE_ENDINGS)) {
      onScreen(`送信が${ending}に終わっても、入力を残し、次の操作が画面にある`, app, {}, async (view) => {
        view.server.intercept = UNCONFIRMED[ending].answer;
        await send(view, app);
        const expected = situation === null ? ["generate"] : offers(policy.rows[situation]);
        await reach(view, () => offered(view, app).join() === expected.join(), `${expected.join("・")}が出るはず`);
        if (situation !== null) assert.equal(says(view, policy.rows[situation].message), true);
        assertInputsKept(view, app);
      });
    }
  }

  for (const [status, reason] of [[403, "forbidden"], [404, "not_found"]]) {
    const handling = policy.refusedRun[reason];
    onScreen(`実行結果を開けない（${status}）とき、表のとおりに消して閉じるか、次の操作を出す`, app, {}, async (view) => {
      const { container, server, router } = view;
      let refusals = 0;
      server.intercept = ({ method, path }) => {
        if (method !== "GET" || !path.startsWith("/ai-runs/")) return undefined;
        refusals += 1;
        return json({ code: reason.toUpperCase(), message: "表示できません。" }, status);
      };
      await send(view, app);
      const outcomes = {
        erase_and_close: async () => {
          await reach(view, () => findAll(container, (node) => node.tagName === "FORM").length === 0, "入力の欄を閉じるはず");
          assert.equal(messages(container, "alert").length > 0, true, "閉じた理由を伝える");
          await act(async () => { await router.navigate(`/ai/${app.featureId}`); });
          server.intercept = null;
          await reach(view, () => button(container, "確認へ進む") !== undefined, "入力の画面へ戻れるはず");
          await assertInputsBlank(container, app);
        },
        return_to_input: async () => {
          const back = () => findAll(container, (node) => node.tagName === "A" && node.textContent === "入力した材料から新しく生成する")[0];
          await reach(view, () => back() !== undefined, "入力へ戻る道があるはず");
          await act(async () => { await router.navigate(back().getAttribute("href")); });
          server.intercept = null;
          assertInputsKept(view, app);
          await reach(view, () => OPERATIONS.generate(view, app), "戻ったら生成できるはず");
        },
        start_new: async () => {
          await reach(view, () => OPERATIONS.generate(view, app), "新しく生成できるはず");
          assert.deepEqual(offered(view, app), offers(policy.rows.run_unreadable));
          assertInputsKept(view, app);
        },
        recheck_run: async () => {
          await reach(view, () => OPERATIONS.recheck_run(view), "確かめ直せるはず");
          assert.deepEqual(offered(view, app), offers(policy.rows.run_unread));
          assertInputsKept(view, app);
        },
      };
      assert.ok(router.state.location.search.includes(GARDEN));
      await outcomes[handling === "erase_and_close" ? handling : handling.instead]();
      await waitUntil(() => refusals > 1, { attempts: 20 });
      assert.equal(refusals, 1, "断られた結果を、操作していないのに読み直さない");
    });
  }
}

test("mail：元の結果を見られないとき、ログインの確かめ直しを繰り返さずに理由を出す", async () => {
  let refusals = 0;
  const refuse = (server) => {
    server.intercept = ({ method, path }) => {
      if (method !== "GET" || !path.startsWith("/ai-runs/")) return undefined;
      refusals += 1;
      return json({ code: "FORBIDDEN", message: "表示できません。" }, 403);
    };
  };
  const view = await open(ALL_APPS.mail, { search: `?sourceRunId=run-1&organizationId=${GARDEN}`, prepare: refuse, ready: (container) => container.textContent.includes("現在の本人・園の範囲では元の結果を確認できません。") });
  try {
    await waitUntil(() => refusals > 1, { attempts: 20 });
    assert.equal(refusals, 1);
  } finally { view.unmount(); }
});
