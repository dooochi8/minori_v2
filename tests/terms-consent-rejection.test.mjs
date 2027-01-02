import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { findAll, installMinDom, MinEvent } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { CONSENT_REQUIRED_CODE } = await import("../packages/contracts/dist/index.js");
const { fetchOrganizationUsage } = await import("../apps/client/dist/types/app/usage/model.js");
const { fetchAiRun, fetchAiRunHistory, observeAiRunEvents } = await import("../apps/client/dist/types/app/ai-results/model.js");
const { createPngUpload } = await import("../apps/client/dist/types/app/file-upload/model.js");
const { createInvitation, fetchManagement, fetchManagementMembers } = await import("../apps/client/dist/types/app/invitations/model.js");
const { acceptInvitation } = await import("../apps/client/dist/types/app/invitations/accept.js");
const { fetchRetentionPolicy } = await import("../apps/client/dist/types/app/retention/model.js");
const { submitImageRun } = await import("../apps/client/dist/types/app/image-generation/model.js");
const { createOrganizationHttp, TextClientError } = await import("../apps/client/dist/types/app/organization-http.js");
const { classifyTextSubmissionFailure, textRunClosing } = await import("../apps/client/dist/types/app/text-generation/hooks.js");
const { textRequestRejectionNotice, textUnavailableCopy } = await import("../apps/client/dist/types/app/text-generation/copy.js");
const { mailGenerationNotice, mailUnavailableButton } = await import("../apps/client/dist/types/app/mail-compose/copy.js");
const { mailAccessLost, mailCopyRevokes, observeMailRun } = await import("../apps/client/dist/types/app/mail-compose/generation-model.js");
const { editorDiscardsDraft } = await import("../apps/client/dist/types/app/shared-form/persistent-editor-model.js");
const { imageDetailFailure } = await import("../apps/client/dist/types/app/image-generation/model.js");
const { gekiCompose } = await import("../apps/client/dist/types/app/geki-compose/compose.js");
const { structuredRunView } = await import("../apps/client/dist/types/app/text-generation/structured-definition.js");
const { textComposeRunView } = await import("../apps/client/dist/types/app/text-generation/compose-definition.js");
const { seisakuCompose } = await import("../apps/client/dist/types/app/seisaku-compose/definition.js");
const { presentYourokuRun, yourokuAccessDenied } = await import("../apps/client/dist/types/app/youroku-compose/model.js");
const { rechecksSession } = await import("../apps/client/dist/types/app/shared-artifacts/model.js");
const { notifyEntryUpdateSession, notifySession } = await import("../apps/client/dist/types/app/ai-results/session-notice.js");
const { updateAiRunHistoryEntry } = await import("../apps/client/dist/types/app/ai-results/history-entry.js");
const { exportRechecksSession, requestExport } = await import("../apps/client/dist/types/app/exports/model.js");
const { fetchFeatureAvailability } = await import("../apps/client/dist/types/app/feature-availability.js");
const { homeAiStatus } = await import("../apps/client/dist/types/app/home-ai-status.js");
const { imageAvailability, imageGenerationSituation } = await import("../apps/client/dist/types/app/image-generation/model.js");
const { imageAvailabilityNotice, imageGenerationGuide, imageRefusalMessage } = await import("../apps/client/dist/types/app/image-generation/copy.js");
const { createTextClient } = await import("../apps/client/dist/types/app/text-generation/client.js");
const { act, renderRoute, renderSignedInRoute, waitUntil } = await import("./helpers/garden-route.mjs");
const { createElement } = await import("../apps/client/node_modules/react/index.js");
const { ExportPanel } = await import("../apps/client/dist/types/app/exports/export-panel.js");
const { default: Usage } = await import("../apps/client/dist/types/app/routes/usage.js");
const { default: Home } = await import("../apps/client/dist/types/app/routes/home.js");
const { default: Mail } = await import("../apps/client/dist/types/app/routes/mail.js");
const { default: Nurie } = await import("../apps/client/dist/types/app/routes/nurie.js");
const { default: Illust } = await import("../apps/client/dist/types/app/routes/illust.js");

const USER = "user-1";
const GARDEN = "garden-1";
const signal = () => new AbortController().signal;
const consentRequired = () => Response.json({ code: CONSENT_REQUIRED_CODE, message: "利用規約とプライバシーポリシーへの同意が必要です。" }, { status: 403 });
const deniedWith = (code) => () => Response.json({ code, message: "権限がありません。" }, { status: 403 });

function png() {
  const bytes = new Uint8Array(57);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  bytes.set([0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0], 8);
  return new File([bytes], "sample.png", { type: "image/png" });
}
const gardens = { userId: USER, organizations: [{ id: GARDEN, name: "ひまわり園", slug: "himawari", role: "owner", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } }] };
const authenticated = () => Response.json({ status: "authenticated", user: { id: USER, name: "みのり先生", email: "minori@example.com" } });

function organizationRequest(answer) {
  return async (path) => {
    if (path === "/api/auth/get-session") return authenticated();
    if (path === "/api/v1/organizations") return Response.json(gardens);
    return answer(path);
  };
}

const SITES = {
  "利用状況": {
    read: async (answer) => (await fetchOrganizationUsage(GARDEN, USER, signal(), answer)).kind,
    consent: "consent_required", denied: "forbidden", code: "USAGE_FORBIDDEN",
  },
  "AI 結果の一覧": {
    read: async (answer) => (await fetchAiRunHistory(answer, GARDEN, USER, {}, signal())).kind,
    consent: "consent_required", denied: "forbidden", code: "HISTORY_ACCESS_DENIED",
  },
  "AI 結果の詳細": {
    read: async (answer) => (await fetchAiRun(answer, "run-1", GARDEN, USER, signal())).kind,
    consent: "consent_required", denied: "forbidden", code: "RUN_ACCESS_DENIED",
  },
  "AI 結果の経過": {
    read: async (answer) => (await observeAiRunEvents({ request: answer, runId: "run-1", signal: signal() })).kind,
    consent: "consent_required", denied: "forbidden", code: "RUN_ACCESS_DENIED",
  },
  "画像のアップロード": {
    read: async (answer) => {
      const upload = createPngUpload({ file: png(), userId: USER, organizationId: GARDEN, request: organizationRequest(answer) });
      return (await upload.run(signal())).kind;
    },
    consent: "consent_required", denied: "forbidden", code: "FILE_FEATURE_FORBIDDEN",
  },
  "管理情報の読み取り": {
    read: async (answer) => (await fetchManagement(answer, USER, GARDEN, signal())).kind,
    consent: "consent_required", denied: "forbidden", code: "MANAGEMENT_FORBIDDEN",
  },
  "職員名の読み取り": {
    read: async (answer) => (await fetchManagementMembers({ request: answer, userId: USER, organizationId: GARDEN, signal: signal() })).kind,
    consent: "consent_required", denied: "forbidden", code: "MANAGEMENT_FORBIDDEN",
  },
  "招待の作成": {
    read: async (answer) => (await createInvitation(answer, GARDEN, "new@example.com", "member", "operation-1")).kind,
    consent: "consent_required", denied: "forbidden", code: "MANAGEMENT_FORBIDDEN",
  },
  "招待の受け入れ": {
    read: async (answer) => (await acceptInvitation(answer, "invitation-1", "token-1", "operation-1")).kind,
    consent: "consent_required", denied: "forbidden", code: "INVITATION_FORBIDDEN",
  },
  "保持期間": {
    read: async (answer) => (await fetchRetentionPolicy(GARDEN, signal(), answer)).kind,
    consent: "consent_required", denied: "forbidden", code: "RETENTION_OWNER_REQUIRED",
  },
  "画像生成の受付": {
    read: async (answer) => (await submitImageRun({ request: answer, featureId: "nurie", organizationId: GARDEN, input: { Theme: "ライオン" }, idempotencyKey: "key-1" })).kind,
    consent: "consent_required", denied: "rejected", code: "ORGANIZATION_FORBIDDEN",
  },
  "文章 API": {
    read: async (answer) => {
      try {
        await createOrganizationHttp({ organizationId: GARDEN, userId: USER }, organizationRequest(answer)).http("/drafts/draft-1", { method: "GET" });
        return "ok";
      } catch (error) {
        return error instanceof TextClientError ? error.code : String(error);
      }
    },
    consent: "consent_required", denied: "forbidden", code: "DRAFT_ACCESS_DENIED",
  },
  "AI 結果の整理（ピン留め・保管・題名）": {
    read: async (answer) => (await updateAiRunHistoryEntry(answer, { runId: "run-1", organizationId: GARDEN, userId: USER }, { pinned: true })).kind,
    consent: "consent_required", denied: "invalid", code: "RUN_ACCESS_DENIED",
  },
  "機能一覧": {
    read: async (answer) => (await fetchFeatureAvailability(answer, signal())).kind,
    consent: "consent_required", denied: "failed", code: "ORGANIZATION_FORBIDDEN",
  },
  "文章の利用可否": {
    read: async (answer) => {
      try {
        return await createTextClient({ featureId: "mail", organizationId: GARDEN, userId: USER }, organizationRequest(answer)).publication(signal());
      } catch (error) {
        return error instanceof TextClientError ? error.code : String(error);
      }
    },
    consent: "consent_required", denied: "forbidden", code: "ORGANIZATION_FORBIDDEN",
  },
};

for (const [name, site] of Object.entries(SITES)) {
  test(`${name}: 403 CONSENT_REQUIRED を権限の拒否と分け、同意が必要として返す`, async () => {
    assert.equal(await site.read(consentRequired), site.consent);
  });

  test(`${name}: CONSENT_REQUIRED でない 403 は今までどおり権限の拒否として返す`, async () => {
    assert.equal(await site.read(deniedWith(site.code)), site.denied);
    assert.equal(await site.read(() => new Response("forbidden", { status: 403 })), site.denied, "本文を読めない 403 も権限の拒否に寄せる");
  });
}

test("文章 API の受付が 403 CONSENT_REQUIRED を返したら、権限の拒否ではなく同意が必要として返す", async () => {
  const http = createOrganizationHttp({ organizationId: GARDEN, userId: USER }, organizationRequest(consentRequired));
  await assert.rejects(http.http("/organizations/garden-1/ai-runs", { method: "POST", body: {}, idempotencyKey: "key-1", expectedStatus: 202 }),
    (error) => error instanceof TextClientError && error.code === "consent_required");
});

test("文章 API の前後の本人確認で Session が同意を求めたら、接続できないではなく同意が必要として返す", async () => {
  const http = createOrganizationHttp({ organizationId: GARDEN, userId: USER }, async (path) => {
    if (path === "/api/auth/get-session") return consentRequired();
    throw new Error(`本人確認の後に ${path} を読んではいけない`);
  });
  await assert.rejects(http.authorize(signal()), (error) => error instanceof TextClientError && error.code === "consent_required");
});

test("AI 結果の画面は、同意が必要なら同意の確認だけを、ログイン切れ（一覧では本人の不一致も）ならログインの確認だけを呼ぶ", () => {
  const called = (reason, scope) => {
    const calls = [];
    notifySession({ onUnauthorized: () => calls.push("unauthorized"), onConsentRequired: () => calls.push("consent") }, reason, scope);
    return calls;
  };
  assert.deepEqual(called("consent_required", "detail"), ["consent"]);
  assert.deepEqual(called("consent_required", "history"), ["consent"]);
  assert.deepEqual(called("unauthorized", "detail"), ["unauthorized"]);
  assert.deepEqual(called("identity_mismatch", "history"), ["unauthorized"]);
  assert.deepEqual(called("identity_mismatch", "detail"), [], "詳細の本人不一致はログインの確認に戻さない");
  for (const reason of ["forbidden", "not_found", "unavailable", "invalid"]) assert.deepEqual(called(reason, "history"), []);
  assert.doesNotThrow(() => notifySession({}, "consent_required", "detail"), "同意の確認を渡さない画面（作成画面）では何も呼ばない");
});

const RELOAD_GUIDE = /利用規約とプライバシーポリシーへの同意が必要です。入力内容をコピーしてから画面を再読み込みして同意し、/u;

test("共有した文書の画面は、ログイン切れと同意待ちだけ Session を確かめ直し、ほかの失敗では確かめ直さない", () => {
  assert.equal(rechecksSession("consent_required"), true);
  assert.equal(rechecksSession("unauthorized"), true);
  for (const reason of ["forbidden", "not_found", "unavailable", "invalid", "conflict", "unknown"]) assert.equal(rechecksSession(reason), false, reason);
});

test("文章の生成画面は、同意が必要なとき入力を破棄せず、再読み込みして同意するよう案内する", () => {
  assert.equal(textRunClosing("seisaku", "consent_required"), null, "入力と編集内容を破棄する扱い（権限の拒否）に入れない");
  const error = { kind: "error", reason: "consent_required" };
  const seisaku = textComposeRunView(seisakuCompose, error);
  assert.equal(seisaku.kind, "error", "製作レシピの入力と編集内容を破棄する扱いに入れない");
  assert.equal(yourokuAccessDenied(error), false);
  assert.equal(mailAccessLost("consent_required"), false, "メールの元の結果が同意待ちでも、入力を破棄して再ログインへ戻さない");
  assert.equal(mailCopyRevokes("consent_required"), false);
  assert.equal(editorDiscardsDraft("consent_required"), false, "下書きの編集内容を消さない");
  for (const [denied, expected] of [[mailAccessLost("forbidden"), true], [mailCopyRevokes("unauthorized"), true], [editorDiscardsDraft("forbidden"), true], [yourokuAccessDenied({ kind: "error", reason: "forbidden" }), true]]) {
    assert.equal(denied, expected, "権限の拒否とログイン切れは今までどおり破棄する");
  }
  assert.match(imageRefusalMessage(imageDetailFailure("nurie", "consent_required", "run-1").refusal), RELOAD_GUIDE, "画像の結果が同意待ちで読めないときも案内する");
  assert.deepEqual(imageDetailFailure("nurie", "forbidden", "run-1"), { kind: "unknown", runId: "run-1" });

  const kept = classifyTextSubmissionFailure({ reason: "consent_required", mutationMayHaveCommitted: false, delivery: "first", target: "new_run" });
  assert.deepEqual(kept, { kind: "request_rejected", reason: "consent_required" });
  const notice = textRequestRejectionNotice({ ...kept, retry: "explicit" });
  assert.match(notice.message, /利用規約とプライバシーポリシーの更新への同意が必要なため、生成していません。入力はそのまま残っています。/u);

  const mail = mailGenerationNotice(observeMailRun(error, "run-1"));
  for (const message of [mail.message, structuredRunView(gekiCompose, error).message, seisaku.message, presentYourokuRun(error).message]) {
    assert.match(message, RELOAD_GUIDE);
    assert.doesNotMatch(message, /権限|破棄しました/u);
  }
});

function headings(container) {
  return findAll(container, (node) => node.tagName === "H1" || node.tagName === "H2").map((node) => node.textContent);
}

test("利用中に規約の版が上がったら、利用状況は「権限がありません」ではなく同意の画面に切り替わる", async () => {
  let consented = true;
  const usagePath = `/api/v1/organizations/${GARDEN}/usage`;
  const screen = await renderSignedInRoute(Usage, "/settings/usage", gardens,
    (container) => headings(container).some((heading) => heading.includes("同意")),
    {
      respond: (url) => {
        if (url.includes("/api/auth/get-session") && !consented) return consentRequired();
        if (url.includes(usagePath)) {
          consented = false;
          return consentRequired();
        }
        return undefined;
      },
    });
  try {
    assert.ok(screen.ready, `同意の画面が出ない: ${headings(screen.container).join(" / ")}`);
    assert.ok(headings(screen.container).some((heading) => heading.replace(/\s/gu, "") === "利用規約とプライバシーポリシーへの同意"));
    assert.doesNotMatch(screen.container.textContent, /権限がありません/u);
  } finally {
    screen.unmount();
  }
});

test("書き出し: 403 CONSENT_REQUIRED は同意が必要、ほかの 403 は今までどおり権限の拒否か書き出せないとして返す", async () => {
  const exportWith = async (answer) => (await requestExport(GARDEN, "own_history", "json", "key-1", answer)).kind;
  assert.equal(await exportWith(consentRequired), "consent_required");
  assert.equal(await exportWith(deniedWith("EXPORT_FORBIDDEN")), "forbidden");
  assert.equal(await exportWith(() => new Response("forbidden", { status: 403 })), "unavailable", "本文を読めない 403 は今までどおり書き出せないに寄せる");
  const deliveredConsent = async (path, init) => init?.method === "POST"
    ? Response.json({ id: "export-1", status: "completed", expires_at: "2026-12-27T00:00:00.000Z" }, { status: 202 })
    : consentRequired();
  assert.equal(await exportWith(deliveredConsent), "consent_required", "受け取りの段階で同意が要ると分かったときも同意が必要として返す");
});

test("機能一覧が同意待ちなら、ホームは生成できると出さず、画像の作成画面は入力を残したまま再読み込みと同意を案内する", () => {
  const garden = { kind: "ready", gardens: [{ id: GARDEN, name: "ひまわり園", role: "owner", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } }], selectedGardenId: GARDEN };
  const home = homeAiStatus([{ id: "nurie", name: "ぬりえ", href: "/ai/nurie" }], { kind: "consent_required" }, garden);
  assert.notEqual(home.apps[0].readiness, "generatable");
  assert.equal(home.notice.title, "利用規約とプライバシーポリシーへの同意が必要です", "Session の確かめ直しが終わるまでも、状態を確認できないではなく同意が必要と出す");
  const availability = imageAvailability({ features: { kind: "consent_required" }, retrying: false, featureId: "nurie", gardenStop: null, externalAiConsent: "granted" });
  assert.equal(availability, "consent_required");
  const situation = imageGenerationSituation({ state: { kind: "idle" }, sourceRunId: null, availability });
  assert.equal(situation, "consent_required");
  for (const feature of ["nurie", "illust"]) {
    const notice = imageAvailabilityNotice(feature, availability);
    assert.match(`${notice.title}${notice.message}`, RELOAD_GUIDE);
    assert.match(imageGenerationGuide(feature, situation).note, RELOAD_GUIDE);
    assert.doesNotMatch(imageGenerationGuide(feature, situation).button, /準備中/u);
  }
  assert.equal(imageAvailability({ features: { kind: "failed" }, retrying: false, featureId: "nurie", gardenStop: null, externalAiConsent: "granted" }), "error", "ほかの失敗は今までどおり再確認を促す");
});

function consentGateShown(container) {
  return headings(container).some((heading) => heading.replace(/\s/gu, "") === "利用規約とプライバシーポリシーへの同意");
}

function button(container, label) {
  return findAll(container, (node) => node.tagName === "BUTTON" && node.textContent.includes(label))[0] ?? null;
}

test("ホームで機能一覧が同意待ちなら、Session を確かめ直して同意の画面に切り替わる", async () => {
  let consented = true;
  const screen = await renderSignedInRoute(Home, "/", gardens, consentGateShown, {
    respond: (url) => {
      if (url.includes("/api/auth/get-session") && !consented) return consentRequired();
      if (url.includes("/api/v1/features")) {
        consented = false;
        return consentRequired();
      }
      return undefined;
    },
  });
  try {
    assert.ok(screen.ready, `同意の画面が出ない: ${headings(screen.container).join(" / ")}`);
    assert.doesNotMatch(screen.container.textContent, /権限がありません/u);
  } finally {
    screen.unmount();
  }
});

test("書き出しの欄は、同意待ちなら失敗と出さずに Session を確かめ直し、権限の拒否では今までどおり失敗を出す", async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const [answer, rechecks, message] of [[consentRequired, 1, null], [deniedWith("EXPORT_FORBIDDEN"), 0, /書き出す権限がありません/u]]) {
      globalThis.fetch = async () => answer();
      let rechecked = 0;
      const Panel = () => createElement(ExportPanel, { organizationId: GARDEN, scope: "own_history", title: "自分の履歴を書き出す", description: "説明", onSessionRecheck: () => { rechecked += 1; } });
      const view = await renderRoute(Panel, "/runs", (container) => button(container, "書き出す") !== null);
      try {
        await act(async () => { button(view.container, "書き出す").dispatchEvent(new MinEvent("click", { bubbles: true })); });
        await waitUntil(() => rechecked > 0 || /権限/u.test(view.container.textContent));
        assert.equal(rechecked, rechecks);
        if (message === null) assert.doesNotMatch(view.container.textContent, /書き出せませんでした|権限がありません/u);
        else assert.match(view.container.textContent, message);
      } finally {
        view.unmount();
      }
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

for (const [name, Screen, url, label] of [
  ["メール返信", Mail, "/ai/mail", "返信文面を生成（同意が必要）"],
  ["ぬりえ", Nurie, "/ai/nurie", "ぬりえを生成（同意が必要）"],
  ["イラスト", Illust, "/ai/illust", "イラストを生成（同意が必要）"],
]) {
  test(`${name}の作成画面は、機能一覧が同意待ちでも Session を確かめ直さず、入力を残したまま準備中と出さずに同意が必要と案内する`, async () => {
    let featuresAnswered = false;
    let sessionChecksAfterFeatures = 0;
    const screen = await renderSignedInRoute(Screen, url, gardens, (container) => button(container, label) !== null, {
      respond: (requested) => {
        if (requested.includes("/api/auth/get-session") && featuresAnswered) {
          sessionChecksAfterFeatures += 1;
          return consentRequired();
        }
        if (requested.includes("/api/v1/features")) {
          featuresAnswered = true;
          return consentRequired();
        }
        return undefined;
      },
    });
    try {
      assert.ok(screen.ready, `同意が必要の案内が出ない: ${findAll(screen.container, (node) => node.tagName === "BUTTON").map((node) => node.textContent).join(" / ")}`);
      assert.equal(sessionChecksAfterFeatures, 0, "作成画面は Session を確かめ直さない（確かめ直すと同意の画面に切り替わり入力が消える）");
      assert.equal(consentGateShown(screen.container), false);
      assert.ok(findAll(screen.container, (node) => node.tagName === "TEXTAREA" || node.tagName === "INPUT").length > 0, "入力欄が残る");
      assert.doesNotMatch(screen.container.textContent, /準備中|まだ公開されていません/u);
    } finally {
      screen.unmount();
    }
  });

  test(`${name}の作成画面を前の画面のログイン済みの記憶で開いたときも、機能一覧が同意待ちなら同意の画面に替えず、入力を残して同意が必要と案内する`, async () => {
    let sessionChecks = 0;
    const rememberedSession = { kind: "authenticated", session: { status: "authenticated", user: { id: USER, name: "みのり先生", email: "minori@example.com" } } };
    const screen = await renderSignedInRoute(Screen, url, gardens, (container) => button(container, label) !== null, {
      rememberedSession,
      respond: (requested) => {
        if (requested.includes("/api/auth/get-session")) sessionChecks += 1;
        if (requested.includes("/api/v1/features")) return consentRequired();
        return undefined;
      },
    });
    try {
      assert.ok(screen.ready, `同意が必要の案内が出ない: ${findAll(screen.container, (node) => node.tagName === "BUTTON").map((node) => node.textContent).join(" / ")}`);
      await waitUntil(() => sessionChecks > 0);
      assert.ok(sessionChecks > 0, "記憶で描いた画面が裏で Session を確かめ直さない");
      assert.equal(consentGateShown(screen.container), false);
      assert.ok(findAll(screen.container, (node) => node.tagName === "TEXTAREA" || node.tagName === "INPUT").length > 0, "入力欄が残る");
      assert.doesNotMatch(screen.container.textContent, /準備中|まだ公開されていません/u);
    } finally {
      screen.unmount();
    }
  });
}

test("書き出しは、ログイン切れと同意待ちだけ Session を確かめ直し、ほかの失敗では確かめ直さない", () => {
  assert.equal(exportRechecksSession("consent_required"), true);
  assert.equal(exportRechecksSession("signed_out"), true);
  for (const kind of ["forbidden", "too_large", "quota_exceeded", "authorization_changed", "expired", "unavailable"]) assert.equal(exportRechecksSession(kind), false, kind);
});

test("AI 結果の整理は、同意が必要なら同意の確認だけを、ログイン切れならログインの確認だけを呼ぶ", () => {
  const called = (kind) => {
    const calls = [];
    notifyEntryUpdateSession({ onUnauthorized: () => calls.push("unauthorized"), onConsentRequired: () => calls.push("consent") }, kind);
    return calls;
  };
  assert.deepEqual(called("consent_required"), ["consent"]);
  assert.deepEqual(called("unauthorized"), ["unauthorized"]);
  for (const kind of ["ready", "invalid_title", "title_unavailable", "not_found", "unavailable", "invalid"]) assert.deepEqual(called(kind), [], kind);
});

test("文章の作成画面（メール・要録・製作・劇）は、同意待ちを準備中や一時停止中と出さず、再読み込みと同意を案内する", () => {
  const copy = textUnavailableCopy("consent_required");
  assert.equal(copy.heading, "利用規約とプライバシーポリシーへの同意が必要です");
  assert.match(copy.blocked, RELOAD_GUIDE, "製作・劇の確認後の案内");
  assert.match(copy.note, RELOAD_GUIDE, "メールの生成欄の案内");
  assert.match(`${copy.heading}。${copy.lead}`, RELOAD_GUIDE, "要録は見出しと本文で同じ文を繰り返さない");
  assert.equal(mailUnavailableButton("consent_required"), "返信文面を生成（同意が必要）");
  assert.equal(mailUnavailableButton("unpublished"), "返信文面を生成（準備中）", "未公開は今までどおり");
  for (const field of ["heading", "blocked", "lead", "note"]) {
    assert.doesNotMatch(copy[field], /準備中|一時停止|まだ公開されていません/u, field);
  }
  assert.equal(textUnavailableCopy("unpublished").heading, "この機能はまだ公開されていません", "未公開は今までどおり");
  assert.equal(textUnavailableCopy("suspended").heading, "この園では一時停止中です", "一時停止は今までどおり");
});
