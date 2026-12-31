import assert from "node:assert/strict";
import test from "node:test";

import { GARDEN, json } from "./helpers/text-app-server.mjs";

const { APPS, GEKI, YOUROKU, button, byId, open, press, submitForm, type, waitUntil } = await import("./helpers/text-compose-screen.mjs");
const { default: Mail } = await import("../apps/client/dist/types/app/routes/mail.js");
const { default: Nurie } = await import("../apps/client/dist/types/app/routes/nurie.js");
const { default: Illust } = await import("../apps/client/dist/types/app/routes/illust.js");

const RUNNING = { status: "running", settlement_status: "not_started", outcome: null, artifact_ids: [], result: null, updated_at: "2026-12-30T00:00:00.000Z", input: null };
const TEXT = "下書きを作っています";
const IMAGE = "画像を作っています";
const SAVED_RESULT = "保存した実行結果を確認しています…";

const SCREENS = [
  { ...APPS["製作レシピ"], shown: TEXT },
  { ...APPS["モンテ流言葉変換"], shown: TEXT },
  { ...GEKI, shown: TEXT },
  { ...YOUROKU, inputs: { "youroku-grade": "年中", "youroku-episode": "積み木で長い道を作った。" }, generate: "指導要録を生成", pressed: true, shown: TEXT },
  { Screen: Mail, featureId: "mail", generated: {}, inputs: { "mail-original-email": "来週の遠足の持ち物を教えてください。", "mail-reply-points": "水筒とお弁当" }, shown: TEXT },
  { Screen: Nurie, featureId: "nurie", generated: {}, inputs: { "nurie-theme": "ぞう", "nurie-target-age": "3〜4歳" }, shown: IMAGE, accepting: "ぬりえの生成を受け付けています" },
  { Screen: Illust, featureId: "illust", generated: {}, inputs: { "illust-content": "園庭の大きな木", "illust-style": "やわらかい水彩" }, shown: IMAGE, accepting: "イラストの生成を受け付けています" },
];

const says = ({ container }, text) => container.textContent.includes(text);
const reach = async (view, condition) => assert.ok(await waitUntil(condition), view.container.textContent.slice(0, 600));
const revealed = () => (document.scrolledIntoView ?? []).filter(({ element }) => element.getAttribute("class") === "generation-progress").length;

function holdStatus(server) {
  const status = Promise.withResolvers();
  server.runOverrides = RUNNING;
  server.intercept = ({ method, path }) => {
    if (path.endsWith("/events")) return new Promise(() => {});
    return method === "GET" && path.startsWith("/ai-runs/") ? status.promise : undefined;
  };
  return () => status.resolve(undefined);
}

for (const app of SCREENS) {
  test(`${app.featureId}：生成を押したら「${app.shown}」を見えるところまで一度だけ出し、受け付けて状態が届いても動かさない`, async () => {
    const view = await open(app);
    try {
      const { container, router, server } = view;
      const releaseStatus = holdStatus(server);
      for (const [id, value] of Object.entries(app.inputs)) await type(byId(container, id), value);
      await press(button(container, "確認へ進む"));
      await press(button(container, "確認して続ける"));
      document.scrolledIntoView = [];
      await (app.pressed ? press(button(container, app.generate)) : submitForm(container));
      await reach(view, () => router.state.location.search.includes("runId=run-1"));
      assert.equal(says(view, app.shown), true);
      assert.equal(revealed(), 1);
      if (app.accepting !== undefined) assert.deepEqual([says(view, app.accepting), says(view, SAVED_RESULT)], [true, false]);
      releaseStatus();
      if (app.accepting !== undefined) await reach(view, () => !says(view, app.accepting));
      assert.equal(says(view, app.shown), true);
      assert.equal(revealed(), 1);
    } finally {
      view.unmount();
    }
  });

  test(`${app.featureId}：途中の実行を開き直したら「${app.shown}」を出すが、画面は動かさない`, async () => {
    document.scrolledIntoView = [];
    let releaseStatus;
    const view = await open(app, { search: `?runId=run-9&organizationId=${GARDEN}`, prepare: (server) => { releaseStatus = holdStatus(server); }, ready: () => true });
    try {
      if (app.accepting !== undefined) {
        await reach(view, () => says(view, SAVED_RESULT));
        assert.equal(says(view, app.accepting), false);
      }
      releaseStatus();
      await reach(view, () => says(view, app.shown));
      assert.equal(revealed(), 0);
    } finally {
      view.unmount();
    }
  });
}

for (const { ending, answer } of [
  { ending: "開けたら", answer: () => undefined },
  { ending: "開けなかったら", answer: () => json({ error: { code: "INTERNAL" } }, 500) },
]) {
  test(`下書きを開いている間だけ画面の位置を保つ印を付け、${ending}外す`, async () => {
    const opening = Promise.withResolvers();
    const prepare = (server) => { server.intercept = ({ method, path }) => method === "POST" && path.endsWith("/drafts") ? opening.promise : undefined; };
    const editor = ({ container }) => [...container.querySelectorAll("section")].find((section) => section.getAttribute("class") === "text-draft-editor");
    const view = await open(APPS["製作レシピ"], { search: `?runId=run-9&organizationId=${GARDEN}`, prepare, ready: (container) => editor({ container }) !== undefined });
    try {
      assert.equal(editor(view).hasAttribute("data-loading"), true);
      opening.resolve(answer());
      await reach(view, () => !editor(view).hasAttribute("data-loading"));
    } finally {
      view.unmount();
    }
  });
}
