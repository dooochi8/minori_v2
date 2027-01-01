import assert from "node:assert/strict";
import test from "node:test";

import { CONSENT_REQUIRED_CODE } from "../packages/contracts/dist/index.js";
import { GARDEN, json } from "./helpers/text-app-server.mjs";

const { button, byId, open, passInputCheck, press, submitForm, type, waitUntil } = await import("./helpers/text-compose-screen.mjs");
const { default: Nurie } = await import("../apps/client/dist/types/app/routes/nurie.js");
const { default: Illust } = await import("../apps/client/dist/types/app/routes/illust.js");

const FAILED_RUN = { status: "failed", outcome: { kind: "failed", code: "PROVIDER_FAILED" }, artifact_ids: [], result: null, updated_at: "2026-12-30T00:00:00.000Z", input: null };
const SCREENS = [
  {
    Screen: Nurie, featureId: "nurie", generated: {},
    inputs: { "nurie-theme": "  ぞう  ", "nurie-target-age": "3〜4歳" }, sent: { theme: "  ぞう  ", target_age: "3〜4歳" },
    generate: "ぬりえを生成", regenerate: "別のぬりえを生成", described: { "nurie-theme": null, "nurie-target-age": null }, description: "誤りの文だけで、注意書きを重ねない",
    unconfirmed: "ぬりえを生成", consentRequired: "状態の再確認が必要です",
    policy: "確認してから、ぬりえを1枚生成します", ready: "下の生成ボタンで入力を送信し、ぬりえを作成します。",
  },
  {
    Screen: Illust, featureId: "illust", generated: {},
    inputs: { "illust-content": "  園庭の大きな木  ", "illust-style": "やわらかい水彩\n" }, sent: { content: "園庭の大きな木", style: "やわらかい水彩" },
    generate: "イラストを生成", regenerate: "別のイラストを生成", described: { "illust-content": "illust-privacy-note", "illust-style": "illust-privacy-note" }, description: "注意書きを指す",
    unconfirmed: "実行状態の確認が必要です", consentRequired: "実行状態の確認が必要です",
    policy: "確認してから、イラストを1枚生成します", ready: "下の生成ボタンで、確認した内容と画風を送信します。",
  },
];

const runId = `?runId=run-9&organizationId=${GARDEN}`;
const posts = ({ server }) => server.requests.map(({ path, body }) => ({ path, body }));
const sendButton = ({ container }, { featureId }) => {
  const section = byId(container, `${featureId}-generate-title`).parentNode.parentNode;
  return section.lastChild;
};
const reach = async (view, condition) => assert.ok(await waitUntil(condition), view.container.textContent.slice(0, 600));
const detailAnswers = (answer) => (server) => { server.intercept = ({ method, path }) => method === "GET" && path.startsWith("/ai-runs/") ? answer() : undefined; };

for (const app of SCREENS) {
  const { featureId } = app;

  test(`${featureId}：確認を終えるまで送らず、終えたら確認した入力をそのまま1回だけ送る`, async () => {
    const view = await open(app);
    try {
      const { container } = view;
      await reach(view, () => container.textContent.includes(app.policy));
      for (const [id, value] of Object.entries(app.inputs)) await type(byId(container, id), value);
      await submitForm(container);
      await press(button(container, "確認へ進む"));
      await submitForm(container);
      assert.deepEqual(posts(view), []);
      await press(button(container, "確認して続ける"));
      assert.equal(container.textContent.includes(app.ready), true);
      assert.equal(sendButton(view, app).textContent, app.generate);
      assert.equal(sendButton(view, app).getAttribute("type"), "submit");
      await submitForm(container);
      await submitForm(container);
      await reach(view, () => view.router.state.location.search.includes("runId=run-1"));
      assert.deepEqual(posts(view), [{ path: `/organizations/${GARDEN}/ai-runs`, body: { feature_id: featureId, input: app.sent, file_ids: [] } }]);
    } finally {
      view.unmount();
    }
  });

  test(`${featureId}：終わった実行からは、元の実行を親にして再生成する`, async () => {
    const view = await open(app, { search: runId, prepare: (server) => { server.runOverrides = FAILED_RUN; } });
    try {
      await reach(view, () => sendButton(view, app).textContent === app.regenerate);
      await passInputCheck(view, app);
      await submitForm(view.container);
      assert.deepEqual(posts(view), [{ path: `/organizations/${GARDEN}/ai-runs`, body: { feature_id: featureId, input: app.sent, file_ids: [], parent_run_id: "run-9" } }]);
    } finally {
      view.unmount();
    }
  });

  test(`${featureId}：受付の成否が分からないあいだは「${app.unconfirmed}」が押せず、送り直さない`, async () => {
    const view = await open(app, { prepare: (server) => { server.acceptRun = () => json({ error: { code: "INTERNAL" } }, 500); } });
    try {
      await reach(view, () => view.container.textContent.includes(app.policy));
      await passInputCheck(view, app);
      await submitForm(view.container);
      await reach(view, () => sendButton(view, app).textContent === app.unconfirmed && sendButton(view, app).getAttribute("disabled") !== null);
      await submitForm(view.container);
      assert.equal(posts(view).length, 1);
    } finally {
      view.unmount();
    }
  });

  test(`${featureId}：再同意が要って実行を読めないときは「${app.consentRequired}」と出す`, async () => {
    const view = await open(app, { search: runId, prepare: detailAnswers(() => json({ code: CONSENT_REQUIRED_CODE, message: "再同意が必要です。" }, 403)) });
    try {
      await reach(view, () => sendButton(view, app).textContent === app.consentRequired);
      assert.equal(sendButton(view, app).getAttribute("disabled") !== null, true);
    } finally {
      view.unmount();
    }
  });

  test(`${featureId}：欄の読み上げの説明は${app.description}`, async () => {
    const view = await open(app);
    try {
      const described = Object.fromEntries(Object.keys(app.described).map((id) => [id, byId(view.container, id).getAttribute("aria-describedby")]));
      assert.deepEqual(described, app.described);
      assert.match(byId(view.container, `${featureId}-privacy-note`).textContent, /^入力内容は確認後、生成時に送信します。.*入力しないでください。$/u);
    } finally {
      view.unmount();
    }
  });
}
