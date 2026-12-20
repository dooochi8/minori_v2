import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { explainStatusOnlyErrorMapping, statusOnlyErrorMappings } from "../scripts/status-only-error-mapping.mjs";

const repositoryRoot = new URL("../", import.meta.url);
const CONSENT_GATE = "/api/v1 の同意の門（apps/api/src/transport/consent/gate.ts）の 403 CONSENT_REQUIRED も権限の拒否に寄る（HIRANO-790 で直す）";
const REVIEWED_STATUS_ONLY = {
  "apps/client/app/ai-results/history-entry.ts": { "status-branch:409": { count: 1, reason: "題名の変更の 409 は HISTORY_TITLE_UNAVAILABLE だけ" } },
  "apps/client/app/ai-results/model.ts": {
    "status-branch:403": { count: 2, reason: `履歴の 403 は HISTORY_ACCESS_DENIED・RUN_ACCESS_DENIED・UNTRUSTED_ORIGIN。${CONSENT_GATE}` },
    "status-branch:409": { count: 1, reason: "events の 409 は CURSOR_OUT_OF_RANGE と CURSOR_TOO_OLD で、どちらも読み直しにする" },
  },
  "apps/client/app/file-upload/model.ts": { "status-branch:403": { count: 1, reason: `ファイルの 403 は FILE_ACCESS_DENIED・FILE_FEATURE_FORBIDDEN・UNTRUSTED_ORIGIN。${CONSENT_GATE}` } },
  "apps/client/app/image-generation/model.ts": {
    "status-branch:409": { count: 1, reason: "受付の 409 は IDEMPOTENCY_CONFLICT だけ" },
    "status-branch:429": { count: 1, reason: "受付の 429 は QUOTA_EXCEEDED だけ" },
  },
  "apps/client/app/invitations/accept.ts": { "status-branch:429": { count: 1, reason: "招待の 429 は INVITATION_RATE_LIMITED だけ" } },
  "apps/client/app/invitations/model.ts": {
    "status-branch:403": { count: 1, reason: `管理情報の読み取りの 403 は MANAGEMENT_FORBIDDEN・UNTRUSTED_ORIGIN。${CONSENT_GATE}` },
    "status-branch:429": { count: 1, reason: "招待の 429 は INVITATION_RATE_LIMITED だけ" },
  },
  "apps/client/app/organization-http.ts": {
    "status-only-lookup:null": { count: 1, reason: "受付の拒否の表に status があるかだけを見て本文を読む入口。扱いは次の find で status・code・message の組で決める" },
    "status-branch:403": { count: 2, reason: `受付の拒否の本文を読めないときと表のどの行とも合わないとき、受付以外の文章 API の拒否の受け皿。${CONSENT_GATE}` },
    "status-branch:409": { count: 1, reason: "文章 API の 409（REVISION_CONFLICT・AUTHORIZATION_CHANGED・IDEMPOTENCY_PAYLOAD_CONFLICT・IDEMPOTENCY_RESULT_EXPIRED・RESTORE_RECEIPT_EXPIRED）と、文章の受付の 409 IDEMPOTENCY_CONFLICT の受け皿。どれも保存先の状態が送った時と変わった扱いで、画面は読み直しを案内する" },
  },
  "apps/client/app/retention/model.ts": {
    "status-branch:403": { count: 1, reason: `保持期間の 403 は RETENTION_OWNER_REQUIRED・UNTRUSTED_ORIGIN。${CONSENT_GATE}` },
    "status-branch:409": { count: 1, reason: "前の文で RETENTION_CHANGE_APPLYING・RETENTION_CHANGE_PENDING を分け、残りの RETENTION_CHANGED・RETENTION_UNCHANGED・IDEMPOTENCY_PAYLOAD_CONFLICT・IDEMPOTENCY_RESULT_EXPIRED を読み直しにする" },
  },
  "apps/client/app/shared-form/components.tsx": { "status-branch:409": { count: 1, reason: "API ではなく端末内の版の照合（shared-form/version-share.ts の shareFormDocument）の結果" } },
  "apps/client/app/usage/model.ts": { "status-branch:403": { count: 1, reason: `利用状況の 403 は USAGE_FORBIDDEN・UNTRUSTED_ORIGIN。${CONSENT_GATE}` } },
};

function clientSourceFiles() {
  return execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "apps/client/app/*.ts", "apps/client/app/*.tsx"], { cwd: repositoryRoot, encoding: "utf8" })
    .split("\0")
    .filter((file) => file !== "" && !file.endsWith(".d.ts") && !/\.test\.tsx?$/u.test(file));
}

const findingKey = (finding) => `${finding.kind}:${finding.status}`;

function countByKey(findings) {
  const counts = {};
  for (const finding of findings) {
    const byKey = (counts[finding.file] ??= {});
    byKey[findingKey(finding)] = (byKey[findingKey(finding)] ?? 0) + 1;
  }
  return counts;
}

function reviewedCounts() {
  const countsOf = (entries) => Object.fromEntries(Object.entries(entries).map(([key, entry]) => [key, entry.count]));
  return Object.fromEntries(Object.entries(REVIEWED_STATUS_ONLY).map(([file, entries]) => [file, countsOf(entries)]));
}

function reviewedReasons() {
  return Object.entries(REVIEWED_STATUS_ONLY).flatMap(([file, entries]) => Object.entries(entries).map(([key, entry]) => `${file} ${key}: ${entry.reason}`)).join("\n");
}

test("apps/client は API の拒否（403・409・429）を status だけで画面の扱いに対応づけない（status-only-error-mapping）", () => {
  const files = clientSourceFiles();
  assert.ok(files.includes("apps/client/app/organization-http.ts"), "apps/client/app の .ts・.tsx を読めていない");
  const findings = files.flatMap((file) => statusOnlyErrorMappings(file, readFileSync(new URL(file, repositoryRoot), "utf8")));
  const unreviewed = findings.filter((finding) => REVIEWED_STATUS_ONLY[finding.file]?.[findingKey(finding)] === undefined);
  assert.deepEqual(unreviewed.map(explainStatusOnlyErrorMapping), []);
  assert.deepEqual(countByKey(findings.filter((finding) => !unreviewed.includes(finding))), reviewedCounts(),
    `status だけで受けてよいと確かめた箇所の件数は REVIEWED_STATUS_ONLY と一致させる（増やさない、直したら減らす）。確かめた理由:\n${reviewedReasons()}`);
});

const labels = (source, fileName = "model.ts") => statusOnlyErrorMappings(fileName, source).map((finding) => `${finding.line}:${finding.kind}:${finding.status}`);

test("#417 の修正前の形（画像の受付の 403 を code を見ずに園の権限の拒否にした）を見つけ、code で分けた形を通す", () => {
  const before = `async function submit(response) {
  const message = response.status === 429 ? "利用上限に達しました。"
    : response.status === 403 ? "この園では画像を生成できません。"
    : "受け付けられませんでした。";
  return message;
}`;
  assert.deepEqual(labels(before), ["2:status-branch:429", "3:status-branch:403"]);
  const after = `async function submit(response) {
  const rejectionCode = response.status === 403 ? await readRejectionCode(response) : null;
  const message = rejectionCode === AI_FEATURE_SUSPENDED_CODE ? AI_FEATURE_SUSPENDED_MESSAGE
    : rejectionCode === EXTERNAL_AI_CONSENT_REQUIRED_CODE ? EXTERNAL_AI_CONSENT_REQUIRED_MESSAGE
    : response.status === 403 ? "この園では画像を生成できません。"
    : "受け付けられませんでした。";
  return message;
}`;
  assert.deepEqual(labels(after), []);
});

test("#432 の修正前の形（status・code の組の表を status だけで引き、先頭の 403 の行に寄せた）を見つけ、組で引く形を通す", () => {
  const table = `const ACCEPTANCE_REJECTIONS = [
  { status: 429, code: "QUOTA_EXCEEDED", reason: "quota_exceeded" },
  { status: 403, code: AI_FEATURE_SUSPENDED_CODE, reason: "feature_suspended" },
  { status: 403, code: EXTERNAL_AI_CONSENT_REQUIRED_CODE, reason: "external_ai_consent_required" },
];`;
  const before = `${table}
function reasonOf(response, rejection) {
  const expected = ACCEPTANCE_REJECTIONS.find((candidate) => candidate.status === response.status);
  return expected !== undefined && rejection.code === expected.code ? expected.reason : null;
}`;
  assert.deepEqual(labels(before), ["7:status-only-lookup:null"]);
  const after = `${table}
function reasonOf(response, rejection) {
  return ACCEPTANCE_REJECTIONS.find((candidate) => candidate.status === response.status && candidate.code === rejection.code)?.reason ?? null;
}`;
  assert.deepEqual(labels(after), []);
});

test("status だけの表（status を鍵にした表、code のない行・code が null の行、Map）を見つけ、code で引く表を通す", () => {
  const source = `const BY_STATUS = { 401: "signed_out", 403: "forbidden", "409": "conflict", [429]: "rate_limited" };
const ROWS = [{ status: 403, reason: "forbidden" }, { status: 404, reason: "not_found" }, { status: 409, code: null }];
const MAPPED = new Map([[409, "conflict"], [404, "not_found"]]);
const BY_CODE = { 403: { CONSENT_REQUIRED: "terms_required", [AI_FEATURE_SUSPENDED_CODE]: "suspended" } };
const NOT_BY_CODE = { 403: { MESSAGE: "x", KIND: "forbidden" } };
const PAIRS = [{ status: 403, code: "CONSENT_REQUIRED", reason: "terms_required" }];
const RESPONSE = { status: 403 };`;
  assert.deepEqual(labels(source), [
    "1:status-keyed-table:403",
    "1:status-keyed-table:409",
    "1:status-keyed-table:429",
    "2:status-only-row:403",
    "2:status-only-row:409",
    "3:status-keyed-table:409",
    "5:status-keyed-table:403",
  ]);
});

test("同じ意味の別の書き方（左右の入れ替え・==・別名・分割代入・定数・Number・includes・Set・switch・添字・some）も見つける", () => {
  const source = `const FORBIDDEN = 403;
const CODED = [409, 429];
function failure(response, rows) {
  if (403 === response.status) return "forbidden";
  if (response.status == 409) return "conflict";
  const httpStatus = response.status;
  if (httpStatus === FORBIDDEN) return "forbidden";
  if ([403, 404].includes(response.status)) return "missing";
  if (CODED.includes(response.status)) return "busy";
  if (new Set([429]).has(response["status"])) return "limited";
  switch (response.status) {
    case 409: return "conflict";
    case 404: return "not_found";
  }
  const { status: renamed } = response;
  let mutable = response.status;
  if (renamed === 403 || mutable === 409) return "either";
  if (Number(response.status) === 429) return "limited";
  if (rows.some((row) => row.status === response.status)) return "known";
  const { status } = response;
  return status === 403 && "forbidden";
}
function parameter({ status: httpStatus }) {
  return httpStatus === 409 ? "conflict" : null;
}`;
  assert.deepEqual(labels(source), [
    "4:status-branch:403",
    "5:status-branch:409",
    "7:status-branch:403",
    "8:status-branch:403",
    "9:status-branch:409",
    "9:status-branch:429",
    "10:status-branch:429",
    "12:status-branch:409",
    "17:status-branch:403",
    "17:status-branch:409",
    "18:status-branch:429",
    "19:status-only-lookup:null",
    "21:status-branch:403",
    "24:status-branch:409",
  ]);
});

test("否定の比較は、その status の側（?: の偽の側、if の else、抜ける if の後ろの文）を判断として見る", () => {
  const source = `function ternary(response) {
  return response.status !== 403 ? "other" : "forbidden";
}
function earlyReturn(response) {
  if (response.status !== 409) return null;
  return "conflict";
}
async function bothByCode(response, body) {
  if (response.status !== 409 && response.status !== 403) return "unavailable";
  if (response.status === 403) return body.code === "CONSENT_REQUIRED" ? "consent_required" : "unavailable";
  return body.code === "CONSENT_VERSION_OUTDATED" ? "stale" : "failed";
}
function notExiting(response) {
  if (response.status !== 403) log(response);
  return "done";
}
function ternaryByCode(response, body) {
  return response.status !== 403 ? "other" : body.code === "CONSENT_REQUIRED" ? "terms_required" : "forbidden";
}
function elseByCode(response, body) {
  if (response.status !== 409) { log(response); } else { return body.code === "REVISION_CONFLICT" ? "stale" : "conflict"; }
  return null;
}
function elseWithoutCode(response) {
  if (response.status !== 409) { log(response); } else { return "conflict"; }
  return null;
}`;
  assert.deepEqual(labels(source), ["2:status-branch:403", "5:status-branch:409", "25:status-branch:409"]);
});

test("code を読んでから分ける形（分岐の中・その status に結び付いた code の条件の後ろ・status と code を両方見る前の if）を通す", () => {
  const source = `async function deletion(response) {
  if (response.status === 401) return { kind: "signed_out" };
  if (response.status === 403) {
    const code = await rejectionCode(response);
    return { kind: code === LAST_OWNER_CODE ? "last_owner" : "failed" };
  }
  if (response.status === 409) return (await rejectionCode(response)) === CANCEL_EXPIRED_CODE ? "expired" : "failed";
  return { kind: "failed" };
}
function feedback(response, body) {
  if (response.status === 403) return body.code === "CONSENT_REQUIRED" ? "consent_required" : "unavailable";
  return response.status === 409 && body["code"] === "CONSENT_VERSION_OUTDATED";
}
function invitation(response, payload) {
  if (response.status === 409) return { kind: "conflict", state: conflictState(payload.state) };
  return null;
}
function pairedFirst(response, body) {
  if (response.status === 403 && body.code === "CONSENT_REQUIRED") return "terms_required";
  if (response.status === 403) return "forbidden";
  return null;
}
function codeFirst(response, body) {
  if (body.code === "REVISION_CONFLICT" && response.status === 409) return "stale";
  return body.code === "X" && response.status === 409 ? "x" : null;
}
function fallthrough(response, body) {
  switch (response.status) {
    case 403:
    case 409: return body.code === "A" ? "a" : "x";
  }
  return null;
}
function elseChain(response, body) {
  if (response.status === 409 && body.code === "REVISION_CONFLICT") return "stale";
  else if (response.status === 409) return "conflict";
  return null;
}
async function either(response) {
  if (response.status === 403 || response.status === 409) {
    const code = await readRejectionCode(response);
    return code === "X" ? "x" : "failed";
  }
  return null;
}
async function fetchOnly(response) {
  const code = [409, 403].includes(response.status) ? await readRejectionCode(response) : null;
  if (response.status === 409) return code === "X" ? "x" : "conflict";
  return null;
}
async function boundToSecond(response) {
  const rejectionCode = [403, 409].includes(response.status) ? await readRejectionCode(response) : null;
  return rejectionCode === "REVISION_CONFLICT" ? "stale" : response.status === 409 ? "conflict" : null;
}`;
  assert.deepEqual(labels(source), []);
});

test("その status に結び付かない code の判定、読んだだけ・入れただけ・code を分けない関数へ渡しただけの code、code の定数、名前だけの code は数えず、`!` の否定も見る", () => {
  const source = `async function unrelated(response, code) {
  if (code === "QUOTA_EXCEEDED") return "quota";
  if (response.status === 403) return "forbidden";
  return null;
}
async function fetched(response) {
  const code = await readRejectionCode(response);
  if (response.status === 403) return "forbidden";
  return null;
}
async function otherStatus(response) {
  const rejectionCode = response.status === 403 ? await readRejectionCode(response) : null;
  return response.status === 429 ? "quota"
    : rejectionCode === AI_FEATURE_SUSPENDED_CODE ? "suspended"
    : response.status === 403 ? "forbidden"
    : response.status === 409 ? "conflict"
    : "failed";
}
function carried(response, body, location) {
  if (response.status === 403) return { kind: "forbidden", code: body.code, errorCode: 1, from: location.state };
  return null;
}
function passedAlong(response, body, location, zipCode) {
  if (response.status === 403) { log(body.code); navigate(location.state); return lookup(zipCode) ? "a" : "forbidden"; }
  return null;
}
function negatedByBang(response) {
  if (!(response.status === 409)) return null;
  return "conflict";
}
function constantOnly(response) {
  return response.status === 409 && AI_FEATURE_SUSPENDED_CODE !== undefined ? "conflict" : null;
}`;
  assert.deepEqual(labels(source), ["3:status-branch:403", "8:status-branch:403", "13:status-branch:429", "16:status-branch:409", "20:status-branch:403", "24:status-branch:403", "28:status-branch:409", "32:status-branch:409"]);
});

test("401・404 など code で分ける必要のない status と、数値でない status は見ない", () => {
  const source = `function result(response, run) {
  if (response.status === 401) return "signed_out";
  if (response.status === 404) return "not_found";
  if (run.status === "succeeded") return "done";
  return null;
}`;
  assert.deepEqual(labels(source), []);
});

test("説明は直し方と正しい置き場所を示す", () => {
  const [finding] = statusOnlyErrorMappings("apps/client/app/x.ts", "function f(r) { return r.status === 403 ? 'forbidden' : null; }");
  const message = explainStatusOnlyErrorMapping(finding);
  assert.match(message, /^apps\/client\/app\/x\.ts:1 status 403 だけで扱いを決めている。/u);
  assert.match(message, /readRejectionCode（apps\/client\/app\/api-mutation\.ts）/u);
  assert.match(message, /CONSENT_REQUIRED/u);
});
