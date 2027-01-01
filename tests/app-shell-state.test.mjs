import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { CORE6_FEATURES } from "../packages/contracts/src/features.ts";

import {
  AI_APPS,
  GARDEN_NOTICE_COPY,
  THEME_DATASET_SCRIPT,
  THEME_STORAGE_KEY,
  createSessionActivityTracker,
  createSessionAttemptGuard,
  createThemeStore,
  getSharedSessionActivityTracker,
  normalizeTheme,
  readThemePreference,
  resetSharedSession,
  restoreSession,
  shouldApplySessionActivityResult,
  writeThemePreference,
} from "../apps/client/dist/types/app/app-shell-model.js";
import { storedDatasetScriptSource } from "../apps/client/dist/types/app/platform/stored-dataset-script.js";

const realSchedule = (delayMs, task) => {
  const id = setTimeout(task, delayMs);
  return () => clearTimeout(id);
};

function manualSchedule() {
  const pending = [];
  const schedule = (delayMs, task) => {
    const entry = { delayMs, task, cancelled: false };
    pending.push(entry);
    return () => {
      entry.cancelled = true;
    };
  };
  return { schedule, pending };
}

const authenticatedSession = {
  status: "authenticated",
  user: { id: "user-1", name: "みのり先生", email: "teacher@example.test" },
};

test("Session復元は認証済み、未認証、応答失敗、通信失敗を区別する", async () => {
  assert.deepEqual(
    await restoreSession(async () => new Response(JSON.stringify(authenticatedSession), { status: 200 })),
    { kind: "authenticated", session: authenticatedSession },
  );

  assert.deepEqual(
    await restoreSession(async () => new Response(JSON.stringify({ status: "signed_out" }), { status: 200 })),
    { kind: "signed_out" },
  );

  assert.deepEqual(
    await restoreSession(async () => new Response("{}", { status: 401 })),
    { kind: "signed_out" },
  );

  assert.deepEqual(
    await restoreSession(async () => new Response("{}", { status: 503 })),
    {
      kind: "error",
      message: "ログイン状態を確認できませんでした。接続を確認して再度お試しください。",
    },
  );

  assert.deepEqual(
    await restoreSession(async () => {
      throw new TypeError("synthetic network failure");
    }),
    {
      kind: "error",
      message: "ログイン状態を確認できませんでした。接続を確認して再度お試しください。",
    },
  );
});

test("Session確認は401と503の応答本文を読まずに閉じる", async () => {
  for (const [status, expected] of [[401, "signed_out"], [503, "error"]]) {
    const body = { pulls: 0, cancels: 0 };
    const state = await restoreSession(async () => new Response(new ReadableStream({
      pull(controller) {
        body.pulls += 1;
        controller.enqueue(new TextEncoder().encode("{}"));
        controller.close();
      },
      cancel() {
        body.cancels += 1;
      },
    }, { highWaterMark: 0 }), { status }));
    assert.equal(state.kind, expected);
    assert.deepEqual(body, { pulls: 0, cancels: 1 });
  }
});

test("Session確認はメンテナンスの印つきの503だけをメンテナンス中とし、本文は読まずに閉じる", async () => {
  const cases = [
    [{ "minori-maintenance": "closed" }, "maintenance"],
    [{ "minori-maintenance": "open" }, "error"],
    [{}, "error"],
  ];
  for (const [headers, expected] of cases) {
    const body = { pulls: 0, cancels: 0 };
    const state = await restoreSession(async () => new Response(new ReadableStream({
      pull(controller) {
        body.pulls += 1;
        controller.enqueue(new TextEncoder().encode("{}"));
        controller.close();
      },
      cancel() {
        body.cancels += 1;
      },
    }, { highWaterMark: 0 }), { status: 503, headers }));
    assert.equal(state.kind, expected, JSON.stringify(headers));
    assert.deepEqual(body, { pulls: 0, cancels: 1 });
  }
  const notUnavailable = await restoreSession(async () => new Response("{}", { status: 500, headers: { "minori-maintenance": "closed" } }));
  assert.equal(notUnavailable.kind, "error");
});

test("園のAPIの前の確認は、メンテナンス・確認失敗を使えない扱い、同意待ちを consent_required、ほかの未ログインの状態と別人を unauthorized にする", async () => {
  const { sessionRejection } = await import("../apps/client/dist/types/app/organization-http.js");
  const authenticated = { kind: "authenticated", session: { status: "authenticated", user: { id: "user-1", name: "n", email: "e@example.com" } } };
  assert.equal(sessionRejection(authenticated, "user-1"), null);
  assert.equal(sessionRejection(authenticated, "user-2"), "unauthorized");
  for (const kind of ["maintenance", "error"]) assert.equal(sessionRejection({ kind, message: "" }, "user-1"), "unavailable", kind);
  assert.equal(sessionRejection({ kind: "consent_required", message: "" }, "user-1"), "consent_required");
  for (const kind of ["restoring", "signed_out", "cleanup_failed", "deletion_pending"]) assert.equal(sessionRejection({ kind, message: "" }, "user-1"), "unauthorized", kind);
});

test("不正な200応答を認証済みとして扱わない", async () => {
  assert.deepEqual(
    await restoreSession(async () => new Response(JSON.stringify({ status: "authenticated" }), { status: 200 })),
    {
      kind: "error",
      message: "ログイン状態を確認できませんでした。接続を確認して再度お試しください。",
    },
  );
});

test("不変user.idのないSession応答は認証済みとして扱わない", async () => {
  assert.deepEqual(
    await restoreSession(async () => new Response(JSON.stringify({
      status: "authenticated",
      user: { name: "みのり先生", email: "teacher@example.test" },
    }), { status: 200 })),
    {
      kind: "error",
      message: "ログイン状態を確認できませんでした。接続を確認して再度お試しください。",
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

test("明示操作のactivityは間隔内の連打を抑え、通信失敗は次回操作を妨げない", async () => {
  let now = 1_000;
  const calls = [];
  const responses = [
    new Response("{}", { status: 503 }),
    new Response(JSON.stringify({ status: "active" }), { status: 200 }),
  ];
  const request = async (input, init) => {
    calls.push({ input, init });
    return responses.shift();
  };
  const tracker = createSessionActivityTracker({ schedule: realSchedule, intervalMs: 5_000, now: () => now });

  assert.equal(await tracker.record(request), "failed");
  assert.equal(await tracker.record(request), "recorded");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].input, "/api/auth/session/activity");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.credentials, "same-origin");

  now += 1_000;
  assert.equal(await tracker.record(request), "throttled");
  now += 5_000;
  responses.push(new Response(JSON.stringify({ status: "active" }), { status: 200 }));
  assert.equal(await tracker.record(request), "recorded");
  assert.equal(calls.length, 3);
});

test("activityの同時実行を1回にまとめ、401をSession失効として返す", async () => {
  let release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  let callCount = 0;
  const tracker = createSessionActivityTracker({ schedule: realSchedule, intervalMs: 1_000 });
  const request = async () => {
    callCount += 1;
    await pending;
    return new Response("{}", { status: 401 });
  };

  const first = tracker.record(request);
  const second = tracker.record(request);
  await Promise.resolve();
  assert.equal(callCount, 1);
  release();
  assert.equal(await first, "signed_out");
  assert.equal(await second, "signed_out");
});

test("古いactivity応答は現在のSession trackerが変わったら失効させない", () => {
  assert.equal(shouldApplySessionActivityResult("signed_out", true, true), true);
  assert.equal(shouldApplySessionActivityResult("signed_out", true, false), false);
  assert.equal(shouldApplySessionActivityResult("signed_out", false, true), false);
  assert.equal(shouldApplySessionActivityResult("signed_out", true, true, false), false);
  assert.equal(shouldApplySessionActivityResult("failed", true, true), false);
});

test("応答がハングしてもactivityのin-flightを解放し、次の操作を再試行できる", async () => {
  let callCount = 0;
  const tracker = createSessionActivityTracker({ schedule: realSchedule, timeoutMs: 5 });
  const request = async () => {
    callCount += 1;
    if (callCount === 1) return new Promise(() => {});
    return new Response(JSON.stringify({ status: "active" }), { status: 200 });
  };

  assert.equal(await tracker.record(request), "failed");
  assert.equal(await tracker.record(request), "recorded");
  assert.equal(callCount, 2);
});

test("レスポンス本文のstallもactivity timeoutで中断し、次の操作を再試行できる", async () => {
  let callCount = 0;
  let cancelled = false;
  const stalledBody = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array([1]));
    },
    pull() {
      return new Promise(() => {});
    },
    cancel() {
      cancelled = true;
    },
  });
  const request = async () => {
    callCount += 1;
    if (callCount === 1) return new Response(stalledBody, { status: 200 });
    return new Response("{}", { status: 200 });
  };
  const tracker = createSessionActivityTracker({ schedule: realSchedule, timeoutMs: 20 });

  assert.equal(await tracker.record(request), "failed");
  assert.equal(cancelled, true);
  assert.equal(await tracker.record(request), "recorded");
  assert.equal(callCount, 2);
});

test("同一emailのrestore世代を跨ぐ旧401は新しいrecord購読者へ共有しない", async () => {
  resetSharedSession();
  let releaseOld;
  const oldPending = new Promise((resolve) => {
    releaseOld = resolve;
  });
  let callCount = 0;
  const request = async () => {
    callCount += 1;
    if (callCount === 1) {
      await oldPending;
      return new Response("{}", { status: 401 });
    }
    return new Response("{}", { status: 200 });
  };
  const oldTracker = getSharedSessionActivityTracker("same@example.test", realSchedule);
  const oldGeneration = oldTracker.getGeneration();
  const oldResult = oldTracker.record(request, oldGeneration);
  await Promise.resolve();

  const currentTracker = getSharedSessionActivityTracker("same@example.test", realSchedule);
  const currentGeneration = currentTracker.getGeneration();
  const currentResult = currentTracker.record(request, currentGeneration);
  assert.equal(currentTracker, oldTracker);
  assert.equal(callCount, 1);

  releaseOld();
  assert.equal(await oldResult, "signed_out");
  assert.equal(await currentResult, "failed");
  assert.equal(
    shouldApplySessionActivityResult(
      "signed_out",
      true,
      true,
      currentTracker.isGenerationCurrent(oldGeneration),
    ),
    false,
  );
  resetSharedSession();
});

test("restore世代を進めても既存activityの間隔抑制を維持する", async () => {
  let now = 1_000;
  let callCount = 0;
  const tracker = createSessionActivityTracker({
    schedule: realSchedule,
    intervalMs: 5_000,
    now: () => now,
  });
  const request = async () => {
    callCount += 1;
    return new Response("{}", { status: 200 });
  };

  assert.equal(await tracker.record(request), "recorded");
  tracker.beginSessionRestore();
  now += 1_000;
  assert.equal(await tracker.record(request), "throttled");
  assert.equal(callCount, 1);
});

test("reset後に旧activityの成功応答で間隔抑制を復活させない", async () => {
  let releaseOld;
  const oldPending = new Promise((resolve) => {
    releaseOld = resolve;
  });
  let callCount = 0;
  const request = async () => {
    callCount += 1;
    if (callCount === 1) {
      await oldPending;
    }
    return new Response("{}", { status: 200 });
  };
  const tracker = createSessionActivityTracker({ schedule: realSchedule, intervalMs: 5_000 });
  const oldResult = tracker.record(request);
  await Promise.resolve();
  tracker.reset();
  releaseOld();

  assert.equal(await oldResult, "recorded");
  assert.equal(await tracker.record(request), "recorded");
  assert.equal(callCount, 2);
});

test("園状態は未接続、空、失敗を別の案内にし、園を選べているときは案内を持たない", () => {
  assert.deepEqual(Object.keys(GARDEN_NOTICE_COPY), ["unconnected", "empty", "failed"]);
  assert.match(GARDEN_NOTICE_COPY.unconnected.description, /未接続/u);
  assert.match(GARDEN_NOTICE_COPY.empty.description, /所属/u);
  assert.match(GARDEN_NOTICE_COPY.failed.description, /取得/u);
});

test("AI Appの入口はカタログのhrefだけで、未接続の機能はhrefを持たない", () => {
  assert.deepEqual(
    AI_APPS.map((app) => [app.id, app.href]),
    [
      ["mail", "/ai/mail"],
      ["seisaku", "/ai/seisaku"],
      ["nurie", "/ai/nurie"],
      ["illust", "/ai/illust"],
      ["unlimited", null],
      ["youroku", "/ai/youroku"],
      ["geki", "/ai/geki"],
      ["otayori", "/ai/otayori"],
      ["denwa", "/ai/denwa"],
      ["hiyari", "/ai/hiyari"],
      ["asobi", "/ai/asobi"],
      ["hattatsu", "/ai/hattatsu"],
      ["ehon", "/ai/ehon"],
      ["kotoba", "/ai/kotoba"],
    ],
  );
});

const appShellModel = await readFile(
  new URL("../apps/client/app/app-shell-model.ts", import.meta.url),
  "utf8",
);
const homeRoute = await readFile(
  new URL("../apps/client/app/routes/home.tsx", import.meta.url),
  "utf8",
);

test("ホームの機能名は機能カタログの14名と一致し、説明文は古い機能名を含まない限り残す", () => {
  assert.deepEqual(
    AI_APPS.map((app) => [app.id, app.name]),
    CORE6_FEATURES.map((feature) => [feature.id, feature.name]),
  );
  assert.deepEqual(
    AI_APPS.map((app) => [app.id, app.name, app.description]),
    [
      ["mail", "メール返信", "保護者向けメールの下書きを整えます。"],
      ["seisaku", "製作レシピ", "年齢や素材に合わせた製作案を考えます。"],
      ["nurie", "ぬりえ", "年齢に合った線画のぬりえを作ります。"],
      ["illust", "イラスト", "保育で使えるオリジナル画像を作ります。"],
      ["unlimited", "minori AI", "日々の相談や調べものを支えます。"],
      ["youroku", "指導要録", "記録をもとに文案と校正結果を作ります。"],
      ["geki", "劇脚本メーカー", "人数と学年に合わせた劇の台本を作ります。"],
      ["otayori", "お便り", "日々の様子や行事を伝える文章を作ります。"],
      ["denwa", "保護者電話対応", "電話で話す順と伝え方を整理します。"],
      ["hiyari", "ヒヤリハット報告", "ヒヤリハットの報告文を整えます。"],
      ["asobi", "保育あそび提案", "年齢と場所に合わせた遊びを提案します。"],
      ["hattatsu", "発達特性サポート", "気になる場面での関わり方を考えます。"],
      ["ehon", "絵本ソムリエ", "テーマや年齢に合う絵本を紹介します。"],
      ["kotoba", "モンテ流言葉変換", "子どもに伝わる前向きな言葉に変えます。"],
    ],
  );
  assert.match(homeRoute, /<h3>\{app\.name\}<\/h3>/u);
  assert.doesNotMatch(appShellModel, /メール作成|製作アイデア|メール返信|製作レシピ|指導要録|minori AI|劇脚本メーカー|お便り|保護者電話対応|ヒヤリハット報告|保育あそび提案|発達特性サポート|絵本ソムリエ|モンテ流言葉変換/u);
  assert.doesNotMatch(homeRoute, /メール作成|製作アイデア/u);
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

test("テーマのストアは保存値を1度だけ読み、変更をすべての購読者へ同じ値で伝える", () => {
  const saved = new Map([[THEME_STORAGE_KEY, "dark"]]);
  let reads = 0;
  const store = createThemeStore(() => ({
    getItem: (key) => {
      reads += 1;
      return saved.get(key) ?? null;
    },
    setItem: (key, value) => saved.set(key, value),
  }));
  const seen = [];
  const stopLayout = store.subscribe(() => seen.push(["layout", store.get()]));
  const stopSettings = store.subscribe(() => seen.push(["settings", store.get()]));

  assert.equal(store.get(), "dark");
  assert.equal(store.get(), "dark");
  assert.equal(reads, 1);

  store.set("light");
  assert.equal(saved.get(THEME_STORAGE_KEY), "light");
  assert.deepEqual(seen, [["layout", "light"], ["settings", "light"]]);

  stopSettings();
  store.set("system");
  assert.deepEqual(seen.at(-1), ["layout", "system"]);
  assert.equal(seen.length, 3);
  stopLayout();
});

test("テーマを保存できない端末でも、選んだテーマをこの起動中は保つ", () => {
  const store = createThemeStore(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  assert.equal(store.get(), "system");
  store.set("dark");
  assert.equal(store.get(), "dark");
});

test("描画前のテーマ適用は保存値を許可された値だけ当て、読めなければsystemにする", () => {
  const run = (getItem) => {
    const documentElement = { dataset: {} };
    new Function("window", "document", storedDatasetScriptSource(THEME_DATASET_SCRIPT))({ localStorage: { getItem } }, { documentElement });
    return documentElement.dataset.theme;
  };
  assert.equal(run((key) => (key === THEME_STORAGE_KEY ? "light" : null)), "light");
  assert.equal(run((key) => (key === THEME_STORAGE_KEY ? "dark" : null)), "dark");
  assert.equal(run(() => "system"), "system");
  assert.equal(run(() => null), "system");
  assert.equal(run(() => "\"><script>"), "system");
  assert.equal(run(() => { throw new DOMException("blocked", "SecurityError"); }), "system");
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

test("activityの要求期限は注入したschedulerで既定5秒に設定し、応答が先なら取り消す", async () => {
  const { schedule, pending } = manualSchedule();
  const tracker = createSessionActivityTracker({ schedule });

  assert.equal(await tracker.record(async () => new Response("{}", { status: 200 })), "recorded");
  assert.equal(pending.length, 1);
  assert.equal(pending[0].delayMs, 5_000);
  assert.equal(pending[0].cancelled, true);
});

test("注入したschedulerの期限が先に来ると要求を中断してfailedを返す", async () => {
  const { schedule, pending } = manualSchedule();
  const tracker = createSessionActivityTracker({ schedule, timeoutMs: 1_000 });
  let aborted = false;
  const result = tracker.record((_path, init) => {
    init.signal.addEventListener("abort", () => {
      aborted = true;
    });
    return new Promise(() => {});
  });

  await Promise.resolve();
  assert.equal(pending[0].delayMs, 1_000);
  pending[0].task();
  assert.equal(await result, "failed");
  assert.equal(aborted, true);
});
