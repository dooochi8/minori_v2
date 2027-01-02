import assert from "node:assert/strict";
import test from "node:test";
import { ORGANIZATION_AI_KEY_UNAVAILABLE_MESSAGE, ORGANIZATION_COST_STOPPED_MESSAGE } from "../packages/contracts/dist/index.js";
import { parseAiRunResponse } from "../apps/client/dist/types/app/ai-results/model.js";
import { imageAvailabilityNotice, imageGenerationGuide, imageRefusalMessage, unreadableRunMessage } from "../apps/client/dist/types/app/image-generation/copy.js";
import { canRegenerateImageRun, imageAvailability, imageDetailFailure, imageFileUrl, imageGenerationSignal, imageGenerationSituation, imageGenerationAction, openedRunState, submitImageRun, selectImageRunGarden } from "../apps/client/dist/types/app/image-generation/model.js";

const image = { reference: "artifact-1", kind: "image", file_id: "file-1", content_type: "image/png", width: 1024, height: 1024, byte_length: 512 };
const wire = { run_id: "run-1", organization_id: "garden-a", user_id: "user-a", feature_id: "nurie", status: "succeeded", settlement_status: "settled", outcome: { kind: "completed", code: null }, artifact_ids: ["artifact-1"], result: image };
const parse = (value) => parseAiRunResponse(value, "run-1", "garden-a", "user-a");

test("保存画像はPNG metadataだけを読み、精算確認待ちでも保持する", () => {
  const result = parse({ ...wire, settlement_status: "reconciliation_pending" });
  assert.equal(result.result.fileId, "file-1");
  assert.equal(result.result.byteLength, 512);
  assert.deepEqual(result.outcome, { kind: "completed", code: null });
  assert.deepEqual(result.artifactIds, ["artifact-1"]);
  assert.equal("content" in result.result, false);
  assert.equal(imageFileUrl(result.result.fileId), "/api/v1/files/file-1/content");
  assert.equal(imageFileUrl(result.result.fileId, true), "/api/v1/files/file-1/content?download=1");
  assert.throws(() => imageFileUrl("https://other.invalid/image.png"));
});

test("公開URL・Base64・不正なPNG metadataは画像結果として受理しない", () => {
  for (const patch of [{ file_id: "../private" }, { content_type: "image/jpeg" }, { width: 1 }, { height: 2048 }, { byte_length: 0 }, { byte_length: 5 * 1024 * 1024 + 1 }, { byte_length: 1.5 }, { url: "https://other.invalid/image.png" }, { pngBase64: "AAAA" }, { content: "<script>" }]) {
    assert.equal(parse({ ...wire, result: { ...image, ...patch } }), null, JSON.stringify(patch));
  }
  assert.equal(parse({ ...wire, feature_id: "mail" }), null);
  assert.equal(parse({ ...wire, outcome: null }), null);
  assert.equal(parse({ ...wire, status: "running" }), null);
  assert.equal(parse({ ...wire, artifact_ids: ["artifact-1", "artifact-1"] }), null);
  assert.equal(parse({ ...wire, artifact_ids: null }), null);
});

test("拒否・空・失敗と成否不明をoutcomeで区別し、結果を捏造しない", () => {
  for (const outcome of [{ kind: "refused", code: "safety" }, { kind: "empty", code: "empty_output" }, { kind: "failed", code: "temporary_failure" }, null]) {
    const result = parse({ ...wire, status: "failed", result: null, outcome });
    assert.deepEqual(result.outcome, outcome);
    assert.equal(result.result, null);
  }
  assert.equal(parse({ ...wire, outcome: { kind: "unknown", code: null } }), null);
});

test("availabilityは機能一覧の明示的な公開だけを許可し、確認中・再確認中・取得失敗を閉じる", () => {
  const ready = (...ids) => ({ kind: "ready", available: new Set(ids) });
  assert.equal(imageAvailability({ features: ready("nurie"), retrying: false, featureId: "nurie", gardenStop: null, externalAiConsent: "granted" }), "available");
  assert.equal(imageAvailability({ features: ready("illust"), retrying: false, featureId: "nurie", gardenStop: null, externalAiConsent: "granted" }), "unavailable");
  assert.equal(imageAvailability({ features: ready(), retrying: false, featureId: "illust", gardenStop: null, externalAiConsent: "granted" }), "unavailable");
  assert.equal(imageAvailability({ features: { kind: "loading" }, retrying: false, featureId: "nurie", gardenStop: null, externalAiConsent: "granted" }), "loading");
  assert.equal(imageAvailability({ features: { kind: "failed" }, retrying: true, featureId: "nurie", gardenStop: null, externalAiConsent: "granted" }), "retrying");
  assert.equal(imageAvailability({ features: { kind: "failed" }, retrying: false, featureId: "nurie", gardenStop: null, externalAiConsent: "granted" }), "error");
});

test("園で使えない理由は、運営の一時停止、未公開、キーの順に伝える", () => {
  const ready = (...ids) => ({ kind: "ready", available: new Set(ids) });
  assert.equal(imageAvailability({ features: { kind: "loading" }, retrying: false, featureId: "nurie", gardenStop: "suspended", externalAiConsent: "granted" }), "suspended");
  assert.equal(imageAvailability({ features: ready("nurie"), retrying: false, featureId: "nurie", gardenStop: "ai_key_unavailable", externalAiConsent: "granted" }), "ai_key_unavailable");
  assert.equal(imageAvailability({ features: ready(), retrying: false, featureId: "nurie", gardenStop: "ai_key_unavailable", externalAiConsent: "granted" }), "unavailable");
  assert.equal(imageAvailability({ features: { kind: "failed" }, retrying: false, featureId: "nurie", gardenStop: "ai_key_unavailable", externalAiConsent: "granted" }), "error");
  const guide = imageGenerationGuide("nurie", imageGenerationSituation({ state: { kind: "idle" }, sourceRunId: null, availability: "ai_key_unavailable" }));
  assert.equal(guide.button, "ぬりえを生成（AIの設定が必要）");
  assert.equal(imageAvailabilityNotice("nurie", "ai_key_unavailable"), null, "園の選択欄の下の案内だけで伝え、同じ内容を2つ並べない");
});

test("外部AIの許可は、園の機能が使えるときにだけ理由にし、許可があると分かるまで生成できるとしない", () => {
  const ready = (...ids) => ({ kind: "ready", available: new Set(ids) });
  const standings = { granted: "available", needed: "external_ai_needed", reload_needed: "external_ai_reload", loading: "loading", unavailable: "external_ai_unconfirmed" };
  for (const [externalAiConsent, availability] of Object.entries(standings)) {
    assert.equal(imageAvailability({ features: ready("nurie"), retrying: false, featureId: "nurie", gardenStop: null, externalAiConsent }), availability);
    assert.equal(imageAvailability({ features: ready("nurie"), retrying: false, featureId: "nurie", gardenStop: "cost_stopped", externalAiConsent }), "cost_stopped");
    assert.equal(imageAvailability({ features: ready(), retrying: false, featureId: "nurie", gardenStop: null, externalAiConsent }), "unavailable");
    assert.equal(imageAvailability({ features: { kind: "failed" }, retrying: false, featureId: "nurie", gardenStop: null, externalAiConsent }), "error");
  }
});

const observed = (overrides) => ({ kind: "ready", run: parse({ ...wire, ...overrides }), observing: false });
const refused = { kind: "failed", refusal: { kind: "rejected", message: "断られました。" } };
const situationOf = (state, runId, availability = "available") => imageGenerationSituation({ state, sourceRunId: runId, availability });

test("生成の案内は、送信中・実行の確認待ち・利用状態の順に状況を1つに決める", () => {
  const idle = { kind: "idle" };
  for (const state of [{ kind: "submitting" }, { kind: "loading", runId: "run-1", justAccepted: false }]) assert.equal(situationOf(state, "run-1", "error"), "busy");
  assert.equal(situationOf({ kind: "unknown", runId: "run-1" }, "run-1", "unavailable"), "run_check");
  assert.equal(situationOf({ kind: "unknown", runId: null }, null, "unavailable"), "acceptance_check");
  assert.equal(situationOf(observed({}), "run-1", "loading"), "checking");
  assert.equal(situationOf(idle, null, "retrying"), "checking");
  assert.equal(situationOf(observed({}), "run-1", "unavailable"), "unavailable");
  assert.equal(situationOf(idle, null, "error"), "error");
  assert.equal(situationOf(observed({}), "run-1"), "regenerate");
  assert.equal(situationOf(idle, null), "submit");
});

test("次の操作がない実行だけ確認を求め、実行が分からない受付は履歴での確認と分ける", () => {
  assert.equal(situationOf({ kind: "unknown", runId: null }, null), "acceptance_check");
  assert.equal(situationOf({ kind: "unknown", runId: null }, "run-1"), "acceptance_check", "再生成の受付が分からないときも、元の実行は読み直せない");
  assert.equal(situationOf({ kind: "unknown", runId: "run-1" }, "run-1"), "run_check");
  assert.equal(situationOf(refused, "run-1"), "run_check");
  assert.equal(situationOf(observed({ status: "failed", result: null, artifact_ids: [], outcome: null }), "run-1"), "run_check");
  assert.equal(situationOf(refused, null), "submit");
});

test("読み直しても変わらない実行だけ新しく生成でき、権限の拒否や通信の失敗は読み直しを待つ", () => {
  const read = (reason) => imageDetailFailure("nurie", reason, "run-1");
  for (const [reason, why] of [["not_found", "missing"], ["identity_unavailable", "missing"], ["identity_mismatch", "other_garden"]]) {
    assert.deepEqual(read(reason), { kind: "unreadable", runId: "run-1", reason: why }, reason);
    assert.equal(situationOf(read(reason), null), "submit", reason);
    assert.equal(situationOf(read(reason), null, "unavailable"), "unavailable", reason);
  }
  for (const reason of ["unauthorized", "forbidden", "unavailable", "invalid"]) {
    assert.deepEqual(read(reason), { kind: "unknown", runId: "run-1" }, reason);
    assert.equal(situationOf(read(reason), "run-1"), "run_check", reason);
  }
  assert.equal(imageGenerationSignal(read("not_found")), "ended");
});

test("開いた実行は、園、取得の結果、機能の順に確かめて状態を決める", () => {
  const run = parse(wire);
  const opened = (detail, overrides = {}) => openedRunState(detail, { runId: "run-1", matchesRunGarden: true, featureId: "nurie", ...overrides });
  const unreadable = (reason) => ({ kind: "unreadable", runId: "run-1", reason });
  const ready = { kind: "ready", run, activity: "observing" };
  assert.deepEqual(opened(ready), { kind: "ready", run, observing: true });
  assert.deepEqual(opened({ ...ready, activity: "refreshing" }), { kind: "ready", run, observing: false });
  assert.deepEqual(opened({ kind: "loading" }), { kind: "loading", runId: "run-1", justAccepted: false });
  assert.deepEqual(opened({ kind: "error", reason: "unavailable" }), { kind: "unknown", runId: "run-1" });
  assert.deepEqual(opened({ kind: "error", reason: "not_found" }), unreadable("missing"));
  assert.deepEqual(opened(ready, { featureId: "illust" }), unreadable("other_feature"));
  assert.deepEqual(opened({ kind: "loading" }, { matchesRunGarden: false }), unreadable("other_garden"), "別の園の URL は、取得を待たずに開けないと伝える");
});

test("開けない実行の説明は、生成できるときだけ新しい生成への進み方を足す", () => {
  const why = "見つからない実行です。読み直しても変わりません。";
  const message = (availability) => unreadableRunMessage("nurie", "missing", availability);
  assert.equal(message("available"), `${why}新しく生成するときは、入力内容を確認してから、生成ボタンを押してください。`);
  for (const availability of ["loading", "retrying", "unavailable", "suspended", "ai_key_unavailable", "cost_stopped", "stop_line_below_one_image", "consent_required", "error"]) {
    assert.equal(message(availability), why, availability);
  }
});

test("園の停止で断られたときは、停止の理由ごとの文を出す", () => {
  for (const [stop, message] of [["ai_key_unavailable", ORGANIZATION_AI_KEY_UNAVAILABLE_MESSAGE], ["cost_stopped", ORGANIZATION_COST_STOPPED_MESSAGE]]) {
    assert.equal(imageRefusalMessage({ kind: "garden_stopped", stop }), message);
  }
});

test("生成ボタンの説明とラベルは、公開前・取得失敗・確認中・再生成でそれぞれの理由を伝える", () => {
  for (const [featureId, name] of [["nurie", "ぬりえ"], ["illust", "イラスト"]]) {
    const guide = (situation) => imageGenerationGuide(featureId, situation);
    assert.match(guide("unavailable").note, /まだ公開されていないため、生成できません/u);
    assert.equal(guide("unavailable").button, `${name}を生成（準備中）`);
    assert.match(guide("error").note, /生成できるか確認できません/u);
    assert.equal(guide("error").button, `${name}を生成（準備中）`);
    assert.deepEqual(guide("checking"), { note: "生成できるか確認しています。", button: "生成できるか確認中…" });
    assert.match(guide("busy").note, /重複して送信しないで/u);
    assert.match(guide("run_check").note, /入力内容は保持しています/u);
    assert.equal(guide("regenerate").button, `別の${name}を生成`);
    assert.equal(guide("submit").button, `${name}を生成`);
  }
  assert.equal(imageGenerationGuide("nurie", "run_check").button, "状態の再確認が必要です");
  assert.equal(imageGenerationGuide("illust", "run_check").button, "実行状態の確認が必要です");
});

test("利用状態の通知は、公開中と最初の確認中には出さない", () => {
  assert.equal(imageAvailabilityNotice("nurie", "available"), null);
  assert.equal(imageAvailabilityNotice("illust", "loading"), null);
  assert.equal(imageAvailabilityNotice("illust", "unavailable").title, "イラストはまだ生成できません。");
  assert.equal(imageAvailabilityNotice("nurie", "suspended").title, "この園では、このAI Appを一時的に止めています。");
  assert.equal(imageGenerationGuide("illust", imageGenerationSituation({ state: { kind: "idle" }, sourceRunId: null, availability: "suspended" })).button, "イラストを生成（一時停止中）");
});

test("POSTはrequestを関数として呼び、same-origin・固定key・再生成の親Runを渡す", async () => {
  const calls = [];
  const request = async function (url, init) {
    assert.equal(this, undefined, "browser fetch cannot receive the options object as this");
    calls.push({ url, init });
    const body = JSON.parse(init.body);
    return Response.json({ run_id: "run-new", status: "queued", parent_run_id: body.parent_run_id ?? null }, { status: 202 });
  };
  const base = { request, featureId: "nurie", organizationId: "garden-a", input: { theme: "ぞう", target_age: "1〜2歳" }, idempotencyKey: "key-1" };
  assert.deepEqual(await submitImageRun(base), { kind: "accepted", runId: "run-new" });
  assert.deepEqual(await submitImageRun(base), { kind: "accepted", runId: "run-new" });
  assert.equal(calls[0].init.headers["Idempotency-Key"], calls[1].init.headers["Idempotency-Key"]);
  assert.equal(calls[0].url, "/api/v1/organizations/garden-a/ai-runs");
  assert.equal(calls[0].init.credentials, "same-origin");
  assert.deepEqual(JSON.parse(calls[0].init.body), { feature_id: "nurie", input: base.input, file_ids: [] });
  await submitImageRun({ ...base, idempotencyKey: "key-2", parentRunId: "run-1" });
  assert.equal(JSON.parse(calls[2].init.body).parent_run_id, "run-1");
  assert.equal(calls[2].init.headers["Idempotency-Key"], "key-2");
});

test("送信後の通信不明・不正receiptはunknown、確定拒否はrejectedとして返す", async () => {
  const base = { featureId: "nurie", organizationId: "garden-a", input: { theme: "ぞう", target_age: "1〜2歳" }, idempotencyKey: "key-1" };
  for (const request of [async () => { throw new Error("offline"); }, async () => new Response("", { status: 503 }), async () => Response.json({ run_id: "run-1" }, { status: 202 }), async () => Response.json({ run_id: "run-1", parent_run_id: "other", status: "queued" }, { status: 202 })]) {
    assert.deepEqual(await submitImageRun({ ...base, request }), { kind: "unknown" });
  }
  assert.equal((await submitImageRun({ ...base, request: async () => new Response("", { status: 403 }) })).kind, "rejected");
  assert.deepEqual(await submitImageRun({ ...base, request: async () => Response.json({ code: "AI_FEATURE_SUSPENDED", message: "x" }, { status: 403 }) }), { kind: "rejected", message: "この園では、このAI Appを一時的に止めています。" });
  assert.deepEqual(await submitImageRun({ ...base, request: async () => Response.json({ code: "EXTERNAL_AI_CONSENT_REQUIRED", message: "x" }, { status: 403 }) }), { kind: "rejected", message: "外部のAI事業者へ入力を送る許可が必要です。画面を開き直して許可してから、もう一度お試しください。" });
  assert.deepEqual(await submitImageRun({ ...base, request: async () => Response.json({ code: "ORGANIZATION_AI_KEY_UNAVAILABLE", message: "x" }, { status: 403 }) }), { kind: "garden_stopped", stop: "ai_key_unavailable" });
  assert.deepEqual(await submitImageRun({ ...base, request: async () => Response.json({ code: "ORGANIZATION_COST_STOPPED", message: "x" }, { status: 429 }) }), { kind: "garden_stopped", stop: "cost_stopped" });
  for (const request of [async () => Response.json({ code: "QUOTA_EXCEEDED", message: "x" }, { status: 429 }), async () => new Response("", { status: 429 })]) {
    assert.deepEqual(await submitImageRun({ ...base, request }), { kind: "rejected", message: "利用上限に達しました。時間をおいてお試しください。" });
  }
  assert.deepEqual(await submitImageRun({ ...base, request: async () => new Response("", { status: 403 }) }), { kind: "rejected", message: "この園では画像を生成できません。所属と権限を確認してください。" });
  assert.equal((await submitImageRun({ ...base, request: async () => new Response("", { status: 401 }) })).kind, "unauthorized");
  assert.deepEqual(await submitImageRun({ ...base, request: async () => new Response("", { status: 409 }) }), { kind: "conflict" });
  assert.equal(imageRefusalMessage({ kind: "unauthorized" }), "ログインの有効期限が切れました。ログインし直してください。");
});


test("成否不明Runから再生成せず、画像成功の精算確認待ちは再生成できる", () => {
  const run = parse(wire);
  assert.equal(canRegenerateImageRun(run), true);
  assert.equal(canRegenerateImageRun({ ...run, settlementStatus: "reconciliation_pending" }), true);
  assert.equal(canRegenerateImageRun({ ...run, result: null, outcome: null, status: "failed" }), false);
  assert.equal(canRegenerateImageRun({ ...run, result: null, outcome: { kind: "failed", code: "temporary_failure" }, status: "failed", settlementStatus: "reconciliation_pending" }), false);
  assert.equal(canRegenerateImageRun({ ...run, result: null, outcome: null, status: "running" }), false);
});


test("再生成の400/403/429受付拒否後は送信を無効にし、親Run再確認後だけ再生成へ戻る", async () => {
  const parent = parse(wire);
  const parentState = { kind: "ready", run: parent, observing: false };
  const input = { theme: "ぞう", target_age: "1〜2歳" };
  for (const status of [400, 403, 429]) {
    assert.equal(imageGenerationAction(parentState, parent.runId), "regenerate");
    let requests = 0;
    const result = await submitImageRun({
      request: async (_url, init) => {
        requests += 1;
        assert.equal(JSON.parse(init.body).parent_run_id, parent.runId);
        return new Response("", { status });
      }, featureId: "nurie", organizationId: "garden-a", input,
      idempotencyKey: `rejected-${status}`, parentRunId: parent.runId,
    });
    assert.equal(result.kind, "rejected");
    const failed = { kind: "failed", message: result.message };
    assert.equal(imageGenerationAction(failed, parent.runId), null);
    assert.equal(imageGenerationAction({ kind: "loading", runId: parent.runId, justAccepted: false }, parent.runId), null);
    assert.equal(requests, 1);
    assert.deepEqual(input, { theme: "ぞう", target_age: "1〜2歳" });
    assert.equal(imageGenerationAction(parentState, parent.runId), "regenerate");
  }
});

test("新規受付の確定拒否は再試行でき、受付不明は親Runの有無によらず再送しない", () => {
  assert.equal(imageGenerationAction({ kind: "failed", message: "受付拒否" }, null), "submit");
  for (const runId of [null, "run-1"]) {
    assert.equal(imageGenerationAction({ kind: "unknown", runId: null }, runId), null);
    assert.equal(imageGenerationAction({ kind: "submitting" }, runId), null);
  }
});

test("保存Runの園は現在本人の取得済み所属にある場合だけ復元する", () => {
  const gardens = [
    { id: "garden-a", name: "ひかり園", slug: "hikari", role: "owner", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } },
    { id: "garden-b", name: "こもれび園", slug: "komorebi", role: "member", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } },
  ];
  const state = { kind: "ready", gardens, selectedGardenId: "garden-a" };
  assert.equal(selectImageRunGarden(state, new URLSearchParams("runId=run1&organizationId=garden-b")).selectedGardenId, "garden-b");
  for (const query of ["runId=run1&organizationId=deleted-garden", "runId=run1&organizationId=other-garden", "runId=run1", "organizationId=garden-b"]) {
    assert.deepEqual(selectImageRunGarden(state, new URLSearchParams(query)), state);
  }
  for (const kind of ["loading", "empty", "unconnected"]) {
    assert.deepEqual(selectImageRunGarden({ kind }, new URLSearchParams("runId=run1&organizationId=garden-b")), { kind });
  }
});
