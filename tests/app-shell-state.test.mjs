import assert from "node:assert/strict";
import test from "node:test";

import {
  AI_APPS,
  GARDEN_STATUS_COPY,
  THEME_STORAGE_KEY,
  createSessionAttemptGuard,
  normalizeTheme,
  readThemePreference,
  restoreSession,
  writeThemePreference,
} from "../apps/client/app/app-shell-model.ts";

const authenticatedSession = {
  status: "authenticated",
  user: { name: "みのり先生", email: "teacher@example.test" },
};

test("Session復元は認証済み、未認証、応答失敗、通信失敗を区別する", async () => {
  assert.deepEqual(
    await restoreSession(async () => new Response(JSON.stringify(authenticatedSession), { status: 200 })),
    { kind: "authenticated", session: authenticatedSession },
  );

  assert.deepEqual(
    await restoreSession(async () => new Response("{}", { status: 401 })),
    { kind: "signed_out" },
  );

  assert.deepEqual(
    await restoreSession(async () => new Response("{}", { status: 503 })),
    {
      kind: "error",
      message: "Sessionを確認できませんでした。接続を確認して再度お試しください。",
    },
  );

  assert.deepEqual(
    await restoreSession(async () => {
      throw new TypeError("synthetic network failure");
    }),
    {
      kind: "error",
      message: "Sessionを確認できませんでした。接続を確認して再度お試しください。",
    },
  );
});

test("不正な200応答を認証済みとして扱わない", async () => {
  assert.deepEqual(
    await restoreSession(async () => new Response(JSON.stringify({ status: "authenticated" }), { status: 200 })),
    {
      kind: "error",
      message: "Sessionを確認できませんでした。接続を確認して再度お試しください。",
    },
  );
});

test("ログアウト後に遅いSession復元結果を反映しない", async () => {
  const guard = createSessionAttemptGuard();
  const attempt = guard.begin();
  let release;
  const delayed = new Promise((resolve) => {
    release = resolve;
  });
  let state = { kind: "restoring" };

  const restore = delayed.then((nextState) => {
    if (guard.isCurrent(attempt)) state = nextState;
  });
  guard.invalidate();
  state = { kind: "signed_out" };
  release({ kind: "authenticated", session: authenticatedSession });
  await restore;

  assert.deepEqual(state, { kind: "signed_out" });
});

test("園状態は未接続、空、失敗、取得済みを別の案内にする", () => {
  assert.deepEqual(Object.keys(GARDEN_STATUS_COPY), ["unconnected", "empty", "failed", "ready"]);
  assert.match(GARDEN_STATUS_COPY.unconnected.description, /未接続/u);
  assert.match(GARDEN_STATUS_COPY.empty.description, /所属/u);
  assert.match(GARDEN_STATUS_COPY.failed.description, /取得/u);
  assert.match(GARDEN_STATUS_COPY.ready.description, /選択/u);
});

test("未実装AI Appは遷移先を持たず実行できない", () => {
  assert.ok(AI_APPS.length >= 6);
  for (const app of AI_APPS) {
    assert.equal(app.availability, "coming_soon");
    assert.equal(app.href, null);
  }
});

test("テーマ保存は許可値だけを受け入れる", () => {
  assert.equal(THEME_STORAGE_KEY, "minori:theme");
  assert.equal(normalizeTheme("light"), "light");
  assert.equal(normalizeTheme("dark"), "dark");
  assert.equal(normalizeTheme("system"), "system");
  assert.equal(normalizeTheme("session-token"), "system");
  assert.equal(normalizeTheme(null), "system");
  assert.equal(readThemePreference(() => ({ getItem: () => "dark" })), "dark");
  assert.equal(readThemePreference(() => ({ getItem: () => { throw new Error("blocked"); } })), "system");
  assert.equal(writeThemePreference(() => ({ setItem: () => {} }), "light"), true);
  assert.equal(writeThemePreference(() => ({ setItem: () => { throw new Error("full"); } }), "light"), false);
});

test("Storage getter自体が失敗してもテーマ読取と保存を画面へthrowしない", () => {
  let getterCalls = 0;
  const blockedStorage = () => {
    getterCalls += 1;
    throw new DOMException("blocked", "SecurityError");
  };

  assert.equal(readThemePreference(blockedStorage), "system");
  assert.equal(writeThemePreference(blockedStorage, "dark"), false);
  assert.equal(getterCalls, 2);
});
