import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { MinEvent, buttonsNamed, findAll, installMinDom, textsByRole } from "./helpers/min-dom.mjs";
import { requestUrl } from "./helpers/request-url.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();
document.oninput = null;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { createElement, useState } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { act, renderSignedInRoute, waitUntil } = await import("./helpers/garden-route.mjs");
const { CONSENT_REQUIRED_CODE, CONVERSATION_RETENTION_DAYS, isOrganizationUsage } = await import("../packages/contracts/dist/index.js");
const { TERMS_CONSENT_REQUIRED_MESSAGE } = await import("../apps/client/dist/types/app/consent/required-copy.js");
const { ConsentGate } = await import("../apps/client/dist/types/app/consent/components.js");
const { canRetryHistory } = await import("../apps/client/dist/types/app/ai-results/labels.js");
const { mailSubmissionChangesNotice } = await import("../apps/client/dist/types/app/mail-compose/generation-model.js");
const { editorKeepsEditForReload } = await import("../apps/client/dist/types/app/shared-form/persistent-editor-model.js");
const { ImageUploadPanel } = await import("../apps/client/dist/types/app/file-upload/components.js");
const { encodeMinimalPng } = await import("../apps/client/dist/types/app/file-upload/png-encoder.js");
const { useGardens } = await import("../apps/client/dist/types/app/garden-hooks.js");
const { useManagement } = await import("../apps/client/dist/types/app/invitations/hooks.js");
const { RetentionSettingsCard } = await import("../apps/client/dist/types/app/retention/components.js");
const { sharedArtifactErrorCopy } = await import("../apps/client/dist/types/app/shared-artifacts/components.js");
const { default: SharedArtifactDetail } = await import("../apps/client/dist/types/app/routes/shared-artifact.js");
const { default: Usage } = await import("../apps/client/dist/types/app/routes/usage.js");
const { TwoFactorSettingsCard, TwoFactorSignInStep } = await import("../apps/client/dist/types/app/two-factor/components.js");
const { TWO_FACTOR_FAILURE_MESSAGES } = await import("../apps/client/dist/types/app/two-factor/model.js");

const USER = "user-1";
const GARDEN = "garden-1";
const SESSION_EXPIRED_MESSAGE = "ログインの有効期限が切れました。ログインし直してください。";

const rejected = (status, code) => () => Response.json({ code, message: "拒否" }, { status });
const offline = () => { throw new TypeError("offline"); };

async function withServer(answer, run) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => answer(new URL(requestUrl(input), "http://localhost").pathname, init?.method ?? "GET", init);
  try {
    return await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

async function mount(element) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  return {
    container,
    text: () => container.textContent,
    alerts: () => textsByRole(container, "alert"),
    async shows(condition, label) {
      assert.ok(await waitUntil(condition), `${label} にならない: ${container.textContent.slice(0, 400)}`);
    },
    async unmount() {
      await act(async () => { root.unmount(); });
      container.remove();
    },
  };
}

const click = (container, name) => act(async () => {
  const [button] = buttonsNamed(container, name);
  assert.ok(button, `${name} のボタンがない: ${container.textContent.slice(0, 400)}`);
  button.dispatchEvent(new MinEvent("click", { bubbles: true }));
});

const submitForm = (container) => act(async () => {
  findAll(container, (node) => node.tagName === "FORM")[0].dispatchEvent(new MinEvent("submit", { bubbles: true, cancelable: true }));
});

const enter = (container, id, value) => act(async () => {
  const [field] = findAll(container, (node) => node.id === id || node.getAttribute("id") === id);
  field.value = value;
  field.dispatchEvent(new MinEvent("input", { bubbles: true }));
});

const garden = (id) => ({ id, name: "ひまわり園", slug: "himawari", role: "owner", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } });
const gardens = (organizations = [garden(GARDEN)], userId = USER) => Response.json({ userId, organizations });

test("同意の画面は、記録できなければ画面に残して理由を出し、ログイン切れなら Session を確かめ直す", async () => {
  const cases = [
    [rejected(500, "INTERNAL_ERROR"), ["同意を記録できませんでした。時間をおいて再度お試しください。"]],
    [rejected(409, "CONSENT_VERSION_OUTDATED"), ["文書の版が新しくなりました。画面を再読み込みしてから、もう一度同意してください。"]],
    [rejected(401, "AUTHENTICATION_REQUIRED"), []],
  ];
  for (const [answer, alerts] of cases) {
    await withServer(answer, async () => {
      let calls = 0;
      const view = await mount(createElement(ConsentGate, { onRecorded: () => { calls += 1; }, signOut: null }));
      const [checkbox] = findAll(view.container, (node) => node.tagName === "INPUT");
      await act(async () => {
        checkbox.checked = true;
        checkbox.dispatchEvent(new MinEvent("click", { bubbles: true }));
      });
      await submitForm(view.container);
      await view.shows(() => calls + view.alerts().length === 1, "送信の結果");
      assert.deepEqual(view.alerts(), alerts);
      await view.unmount();
    });
  }
});

test("園の一覧の取得は、ログイン切れと本人の不一致のときだけ Session を確かめ直す", async () => {
  const cases = [
    [rejected(401, "AUTHENTICATION_REQUIRED"), 1],
    [() => gardens([garden(GARDEN)], "another-user"), 1],
    [rejected(500, "INTERNAL_ERROR"), 0],
  ];
  for (const [answer, rechecks] of cases) {
    await withServer(answer, async () => {
      let calls = 0;
      let state = null;
      function Probe({ report }) {
        const [signedIn, setSignedIn] = useState(true);
        report(useGardens({ enabled: signedIn, identityKey: USER, onUnauthorized: () => { calls += 1; setSignedIn(false); } }).state);
        return null;
      }
      const view = await mount(createElement(Probe, { report: (next) => { state = next; } }));
      const settled = rechecks === 0 ? "failed" : "unconnected";
      await view.shows(() => state.kind === settled, settled);
      assert.equal(calls, rechecks);
      await view.unmount();
    });
  }
});

test("園の管理は、読めない理由ごとに表示と Session の確かめ直しを分ける", async () => {
  const members = (userId) => Response.json({ userId, organizationId: GARDEN, members: [] });
  const cases = [
    [rejected(401, "AUTHENTICATION_REQUIRED"), { kind: "failed", message: SESSION_EXPIRED_MESSAGE }, 1],
    [(path) => path.endsWith("/members") ? members("another-user") : Response.json({ userId: USER, organizationId: GARDEN, invitations: [] }), { kind: "failed", message: SESSION_EXPIRED_MESSAGE }, 1],
    [rejected(403, CONSENT_REQUIRED_CODE), { kind: "failed", message: TERMS_CONSENT_REQUIRED_MESSAGE }, 1],
    [rejected(403, "MANAGEMENT_FORBIDDEN"), { kind: "forbidden" }, 0],
    [rejected(503, "SERVICE_UNAVAILABLE"), { kind: "failed" }, 0],
    [rejected(500, "INTERNAL_ERROR"), { kind: "failed" }, 0],
  ];
  for (const [answer, expected, rechecks] of cases) {
    let calls = 0;
    let management = null;
    const request = async (input) => answer(String(input));
    function Probe({ report }) {
      report(useManagement({ identityKey: USER, userId: USER, organizationId: GARDEN, request, onSessionRecheck: () => { calls += 1; } }));
      return null;
    }
    const view = await mount(createElement(Probe, { report: (next) => { management = next; } }));
    await view.shows(() => !["loading", "unconnected"].includes(management.state.kind), "読み取りの結果");
    assert.equal(management.state.kind, expected.kind);
    if (expected.message !== undefined) assert.equal(management.state.message, expected.message);
    assert.equal(calls, rechecks, JSON.stringify(management.state));
    await view.unmount();
  }
});

test("園の管理の操作が通信できずに終わっても、一覧を読み直さず Session も確かめ直さない", async () => {
  let calls = 0;
  let reads = 0;
  let management = null;
  const request = async (input) => {
    const path = String(input);
    if (path.endsWith("/resend")) return rejected(503, "SERVICE_UNAVAILABLE")();
    reads += 1;
    return Response.json({ userId: USER, organizationId: GARDEN, ...(path.endsWith("/members") ? { members: [] } : { invitations: [] }) });
  };
  function Probe({ report }) {
    report(useManagement({ identityKey: USER, userId: USER, organizationId: GARDEN, request, onSessionRecheck: () => { calls += 1; } }));
    return null;
  }
  const view = await mount(createElement(Probe, { report: (next) => { management = next; } }));
  await view.shows(() => management.state.kind === "empty", "空の一覧");
  const before = reads;
  let result = null;
  await act(async () => { result = await management.resend("invitation-1"); });
  assert.notEqual(result.kind, "ok");
  assert.equal(reads, before);
  assert.equal(calls, 0);
  await view.unmount();
});

function retentionPolicy() {
  return Response.json({ organization_id: GARDEN, data_type: "conversation", days: 90, options: CONVERSATION_RETENTION_DAYS, pending: null, can_change: true });
}

test("保持期間の取得は、ログイン切れと再同意待ちなら Session を確かめ直し、ほかの失敗は取り直せる表示にする", async () => {
  const cases = [
    [rejected(401, "AUTHENTICATION_REQUIRED"), 1],
    [rejected(403, CONSENT_REQUIRED_CODE), 1],
    [rejected(403, "RETENTION_OWNER_REQUIRED"), 0],
    [rejected(503, "SERVICE_UNAVAILABLE"), 0],
  ];
  for (const [answer, rechecks] of cases) {
    await withServer(answer, async () => {
      let calls = 0;
      const view = await mount(createElement(RetentionSettingsCard, { organizationId: GARDEN, gardenName: "ひまわり園", onSessionRecheck: () => { calls += 1; } }));
      await view.shows(() => calls + view.alerts().length === 1, "取得の結果");
      assert.equal(calls, rechecks);
      await view.unmount();
    });
  }
});

test("保持期間の変更は、拒否の理由ごとに、確かめ直し・読み直し・やり直しの案内を分ける", async () => {
  const cases = [
    { answer: rejected(401, "AUTHENTICATION_REQUIRED"), rechecks: 1, reads: 1, text: null },
    { answer: rejected(403, CONSENT_REQUIRED_CODE), rechecks: 1, reads: 1, text: TERMS_CONSENT_REQUIRED_MESSAGE },
    { answer: rejected(409, "RETENTION_CHANGE_PENDING"), rechecks: 0, reads: 2, text: "すでに予約中の変更があります。取り消してから、もう一度お試しください。" },
    { answer: rejected(409, "RETENTION_CHANGED"), rechecks: 0, reads: 2, text: "保持期間の設定が更新されていたため、表示を更新しました。内容を確認してから、もう一度お試しください。" },
    { answer: rejected(409, "RETENTION_CHANGE_APPLYING"), rechecks: 0, reads: 1, text: "前の変更を既存のデータに適用しています。しばらくしてから、もう一度お試しください。" },
    { answer: offline, rechecks: 0, reads: 1, text: "保持期間の設定を変更できませんでした。時間をおいて再度お試しください。" },
  ];
  for (const { answer, rechecks, reads, text } of cases) {
    let calls = 0;
    let policyReads = 0;
    await withServer((path) => {
      if (path.endsWith("/preview")) return answer();
      policyReads += 1;
      return retentionPolicy();
    }, async () => {
      const view = await mount(createElement(RetentionSettingsCard, { organizationId: GARDEN, gardenName: "ひまわり園", onSessionRecheck: () => { calls += 1; } }));
      await view.shows(() => view.text().includes("90日"), "今の保持期間");
      const [select] = findAll(view.container, (node) => node.tagName === "SELECT");
      await act(async () => {
        select.value = "30";
        select.dispatchEvent(new MinEvent("change", { bubbles: true }));
      });
      await click(view.container, "影響を確認する");
      await view.shows(() => calls === rechecks && policyReads === reads && (text === null || view.text().includes(text)), text ?? "Session の確かめ直し");
      await view.unmount();
    });
  }
});

test("利用状況は、ログイン切れと本人の不一致なら Session を確かめ直し、権限なしと取得の失敗は分けて案内する", async () => {
  const usagePath = `/api/v1/organizations/${GARDEN}/usage`;
  const otherUserUsage = {
    user_id: "another-user", organization_id: GARDEN, period: "2026-12", as_of: "2026-12-05T13:00:00.000Z", data_state: "not_recorded",
    estimated_cost_jpy_micros: null, unsettled_reservation_jpy_micros: null, balances: [],
    cost_lines: { warning_jpy: 1_000, stop_jpy: 3_000, version: 0, reached: null, image_reservation_jpy: 48 },
  };
  assert.ok(isOrganizationUsage(otherUserUsage), "試験の入力は利用状況の契約を満たすこと");
  const cases = [
    [rejected(403, "USAGE_FORBIDDEN"), "この園の利用状況を表示する権限がありません", 1],
    [rejected(503, "SERVICE_UNAVAILABLE"), "利用状況を取得できません", 1],
    [rejected(401, "AUTHENTICATION_REQUIRED"), null, 2],
    [() => Response.json(otherUserUsage), null, 2],
  ];
  for (const [answer, title, expectedSessionReads] of cases) {
    let sessionReads = 0;
    const view = await renderSignedInRoute(Usage, "/settings/usage", { userId: USER, organizations: [garden(GARDEN)] },
      (container) => title === null ? sessionReads >= expectedSessionReads : textsByRole(container, "alert").includes(title),
      {
        respond: (url) => {
          if (url.includes("/api/auth/get-session")) sessionReads += 1;
          return url.includes(usagePath) ? answer() : undefined;
        },
      });
    try {
      assert.ok(view.ready, `${title}: ${view.container.textContent.slice(0, 400)}`);
      if (title !== null) assert.equal(sessionReads, expectedSessionReads);
    } finally {
      view.unmount();
    }
  }
});

test("共有の詳細は、取り直せば読めるかもしれない失敗だけに「もう一度取得する」を出し、ログイン切れと再同意待ちは Session を確かめ直す", async () => {
  const cases = [
    ["unavailable", rejected(503, "SERVICE_UNAVAILABLE"), true],
    ["invalid", () => Response.json({}), true],
    ["not_found", rejected(404, "NOT_FOUND"), false],
    ["forbidden", rejected(403, "FORBIDDEN"), false],
  ];
  const openShare = (isReady, respond) => renderSignedInRoute(SharedArtifactDetail, `/shared/share-1?organizationId=${GARDEN}`, { userId: USER, organizations: [garden(GARDEN)] }, isReady, { path: "/shared/:shareId", respond });
  const sharePath = "/api/v1/shared-artifacts/share-1";
  for (const [reason, answer, retryable] of cases) {
    const { title } = sharedArtifactErrorCopy(reason, "detail");
    const view = await openShare((container) => container.textContent.includes(title), (url) => url.includes(sharePath) ? answer() : undefined);
    try {
      assert.ok(view.ready, `${reason}: ${view.container.textContent.slice(0, 400)}`);
      assert.equal(buttonsNamed(view.container, "もう一度取得する").length, retryable ? 1 : 0, reason);
    } finally {
      view.unmount();
    }
  }
  for (const answer of [rejected(401, "AUTHENTICATION_REQUIRED"), rejected(403, CONSENT_REQUIRED_CODE)]) {
    let refused = false;
    const view = await openShare((container) => refused && container.textContent.includes("ログイン状態を確認しています"), (url) => {
      if (refused && url.includes("/api/auth/get-session")) return Promise.withResolvers().promise;
      if (!url.includes(sharePath)) return undefined;
      refused = true;
      return answer();
    });
    try {
      assert.ok(view.ready, view.container.textContent.slice(0, 400));
    } finally {
      view.unmount();
    }
  }
});

const enrollment = () => Response.json({
  status: "confirmation_required",
  totpUri: "otpauth://totp/minori:user?secret=JBSWY3DPEHPK3PXP&issuer=minori",
  recoveryCodes: Array.from({ length: 10 }, (_, index) => `abcd${"abcdefghjk"[index]}-23456`),
});

async function openTwoFactorSettings(onUnauthorized = () => undefined) {
  const view = await mount(createElement(TwoFactorSettingsCard, { onUnauthorized }));
  await view.shows(() => view.text().includes("2段階認証を設定する"), "設定の画面");
  await enter(view.container, "two-factor-password", "correct-horse-battery");
  return view;
}

test("2段階認証の設定の開始は、ログイン切れ・状態の食い違い・その他の失敗を分けて扱う", async () => {
  const cases = [
    { answer: rejected(401, "AUTHENTICATED_SESSION_REQUIRED"), signedOut: 1, reads: 1, message: null },
    { answer: rejected(409, "TWO_FACTOR_ALREADY_ENABLED"), signedOut: 0, reads: 2, message: TWO_FACTOR_FAILURE_MESSAGES.already_enabled },
    { answer: rejected(503, "TWO_FACTOR_UNAVAILABLE"), signedOut: 0, reads: 1, message: TWO_FACTOR_FAILURE_MESSAGES.unavailable },
  ];
  for (const { answer, signedOut, reads, message } of cases) {
    let calls = 0;
    let statusReads = 0;
    await withServer((path) => {
      if (path.endsWith("/enable")) return answer();
      statusReads += 1;
      return Response.json({ enabled: false });
    }, async () => {
      const view = await openTwoFactorSettings(() => { calls += 1; });
      await submitForm(view.container);
      await view.shows(() => calls === signedOut && statusReads === reads && (message === null || view.text().includes(message)), message ?? "ログイン切れ");
      await view.unmount();
    });
  }
});

test("2段階認証のコードの確認は、設定のやり直しが要る失敗だけ最初へ戻し、コードの間違いは設定キーを残す", async () => {
  const cases = [
    { answer: rejected(409, "TWO_FACTOR_SETUP_REQUIRED"), keepsKey: false, message: TWO_FACTOR_FAILURE_MESSAGES.setup_required },
    { answer: rejected(503, "TWO_FACTOR_UNAVAILABLE"), keepsKey: true, message: TWO_FACTOR_FAILURE_MESSAGES.unavailable },
    { answer: rejected(401, "TWO_FACTOR_CODE_REJECTED"), keepsKey: true, message: TWO_FACTOR_FAILURE_MESSAGES.code_rejected },
  ];
  for (const { answer, keepsKey, message } of cases) {
    await withServer((path) => path.endsWith("/enable") ? enrollment() : path.endsWith("/confirm") ? answer() : Response.json({ enabled: false }), async () => {
      const view = await openTwoFactorSettings();
      await submitForm(view.container);
      await view.shows(() => view.text().includes("JBSW Y3DP EHPK 3PXP"), "設定キー");
      await enter(view.container, "two-factor-confirm-code", "123456");
      await submitForm(view.container);
      await view.shows(() => view.alerts().includes(message), message);
      assert.equal(view.text().includes("JBSW Y3DP EHPK 3PXP"), keepsKey);
      await view.unmount();
    });
  }
});

test("2段階認証のコードの確認中にログインが切れたら、コードの誤りにせず Session を確かめ直す", async () => {
  await withServer((path) => path.endsWith("/enable") ? enrollment() : path.endsWith("/confirm") ? rejected(401, "AUTHENTICATED_SESSION_REQUIRED")() : Response.json({ enabled: false }), async () => {
    let calls = 0;
    const view = await openTwoFactorSettings(() => { calls += 1; });
    await submitForm(view.container);
    await view.shows(() => view.text().includes("JBSW Y3DP EHPK 3PXP"), "設定キー");
    await enter(view.container, "two-factor-confirm-code", "123456");
    await submitForm(view.container);
    await view.shows(() => calls === 1, "Session の確かめ直し");
    assert.deepEqual(view.alerts(), []);
    await view.unmount();
  });
});

test("ログインのコードの確認は、ログイン済みなら進み、やり直しが要る失敗は最初の入力へ戻し、ほかは同じ欄で待つ", async () => {
  const cases = [
    { answer: rejected(409, "ALREADY_SIGNED_IN"), verified: 1, restarts: [], alerts: [] },
    { answer: rejected(429, "TWO_FACTOR_LOCKED"), verified: 0, restarts: [TWO_FACTOR_FAILURE_MESSAGES.locked], alerts: [] },
    { answer: rejected(401, "TWO_FACTOR_CHALLENGE_EXPIRED"), verified: 0, restarts: [TWO_FACTOR_FAILURE_MESSAGES.challenge_expired], alerts: [] },
    { answer: rejected(401, "TWO_FACTOR_CODE_REUSED"), verified: 0, restarts: [TWO_FACTOR_FAILURE_MESSAGES.code_reused], alerts: [] },
    { answer: rejected(403, "ACCOUNT_UNAVAILABLE"), verified: 0, restarts: [TWO_FACTOR_FAILURE_MESSAGES.account_unavailable], alerts: [] },
    { answer: rejected(401, "TWO_FACTOR_CODE_REJECTED"), verified: 0, restarts: [], alerts: [TWO_FACTOR_FAILURE_MESSAGES.code_rejected] },
    { answer: rejected(429, "TWO_FACTOR_RATE_LIMITED"), verified: 0, restarts: [], alerts: [TWO_FACTOR_FAILURE_MESSAGES.rate_limited] },
    { answer: rejected(503, "TWO_FACTOR_UNAVAILABLE"), verified: 0, restarts: [], alerts: [TWO_FACTOR_FAILURE_MESSAGES.unavailable] },
  ];
  for (const { answer, verified, restarts, alerts } of cases) {
    await withServer(answer, async () => {
      const seen = { verified: 0, restarts: [] };
      const view = await mount(createElement(TwoFactorSignInStep, { onVerified: async () => { seen.verified += 1; }, onRestart: (message) => { seen.restarts.push(message); } }));
      await enter(view.container, "two-factor-sign-in-code", "123456");
      await submitForm(view.container);
      await view.shows(() => seen.verified + seen.restarts.length + view.alerts().length === 1, "確認の結果");
      assert.deepEqual({ ...seen, alerts: view.alerts() }, { verified, restarts, alerts });
      await view.unmount();
    });
  }
});

const pngBytes = await encodeMinimalPng({ width: 2, height: 2, data: new Uint8ClampedArray(16).fill(255) }, "deflate", new AbortController().signal);
const pngFile = () => new File([pngBytes], "sample.png", { type: "image/png" });

async function uploadThroughPanel(answer) {
  let rechecks = 0;
  return withServer(answer, async () => {
    const gardenState = { kind: "ready", gardens: [garden(GARDEN)], selectedGardenId: GARDEN };
    const view = await mount(createElement(ImageUploadPanel, { userId: USER, gardenState, onSelectGarden: () => undefined, onRefreshGardens: () => undefined, onSessionRecheck: () => { rechecks += 1; } }));
    const [input] = findAll(view.container, (node) => node.tagName === "INPUT");
    await act(async () => {
      input.files = [pngFile()];
      input.dispatchEvent(new MinEvent("change", { bubbles: true }));
    });
    await view.shows(() => view.text().includes("sample.png"), "選んだ画像");
    await click(view.container, "この園へアップロード");
    await view.shows(() => view.alerts().length === 1 || view.text().includes("アップロードが完了しました。"), "送信の結果");
    const result = { rechecks, keepsImage: view.text().includes("sample.png"), retries: buttonsNamed(view.container, "同じ送信を再試行").length === 1, alerts: view.alerts() };
    await view.unmount();
    return result;
  });
}

test("画像の送信は、ログイン切れと権限なしで選択を外し、再同意と送信の失敗では画像を残す", async () => {
  const uploadAnswers = (answer) => (path) => path === "/api/v1/organizations" ? gardens() : answer();
  const expectations = [
    [rejected(401, "AUTHENTICATION_REQUIRED"), { rechecks: 1, keepsImage: false, retries: false }],
    [rejected(403, "FILE_FEATURE_FORBIDDEN"), { rechecks: 0, keepsImage: false, retries: false }],
    [rejected(403, CONSENT_REQUIRED_CODE), { rechecks: 1, keepsImage: true, retries: false }],
    [rejected(503, "SERVICE_UNAVAILABLE"), { rechecks: 0, keepsImage: true, retries: true }],
    [rejected(500, "INTERNAL_ERROR"), { rechecks: 0, keepsImage: true, retries: true }],
    [rejected(409, "FILE_REJECTED"), { rechecks: 0, keepsImage: true, retries: false }],
  ];
  for (const [answer, expected] of expectations) {
    const { alerts, ...result } = await uploadThroughPanel(uploadAnswers(answer));
    assert.deepEqual(result, expected, alerts.join());
    assert.equal(alerts.length, 1);
  }
});

test("画像の送信が最後まで進めば、完了を伝えて再試行を出さない", async () => {
  const uploadUrl = `https://${"a".repeat(32)}.r2.cloudflarestorage.com/minori-files/private/${GARDEN}/${USER}/file-1.png?X-Amz-Signature=${"b".repeat(64)}`;
  const result = await uploadThroughPanel((path, method) => {
    if (path === "/api/v1/organizations") return gardens();
    if (path.endsWith("/uploads")) return Response.json({ file_id: "file-1", upload_url: uploadUrl, expires_at: new Date(Date.now() + 600_000).toISOString() });
    if (method === "PUT") return new Response(null, { status: 200 });
    return Response.json({ file_id: "file-1", status: "ready" });
  });
  assert.deepEqual(result, { rechecks: 0, keepsImage: true, retries: false, alerts: [] });
});

test("理由ごとの扱いの表は、再取得できる失敗・送る前に断った理由・編集を残して読み直す理由だけを選ぶ", () => {
  const chosen = (reasons, choose) => reasons.filter(choose).sort();
  const answers = ["unauthorized", "consent_required", "forbidden", "not_found", "invalid", "unavailable"];
  assert.deepEqual(chosen([...answers, "identity_mismatch", "identity_unavailable"], canRetryHistory), ["invalid", "not_found", "unavailable"]);
  assert.deepEqual(chosen([...answers, "conflict", "unknown"], editorKeepsEditForReload), ["conflict", "unknown"]);
  const beforeRequest = ["busy", "feature_unavailable", "invalid_parent", "not_ready", "run_selected", "storage_unavailable"];
  assert.deepEqual(chosen([...answers, "conflict", "unknown", ...beforeRequest], (reason) => !mailSubmissionChangesNotice({ kind: "rejected", reason })), beforeRequest);
});
