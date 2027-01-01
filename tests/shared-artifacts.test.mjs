import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { EHON_FIXTURES, GEKI_FIXTURES, TEXT_BLANK_FIELDS, TEXT_FEATURE_IDS, TEXT_FIELD_FEATURE_IDS, TEXT_FIELDS } from "../packages/contracts/dist/index.js";
import {
  fetchSharedArtifact,
  fetchSharedArtifactPage,
  revokeSharedArtifact,
  sharedArtifactAuthorLabel,
  sharedArtifactCopies,
  sharedArtifactTitle,
  sharedArtifactView,
  sharedArtifactVisibilityLabel,
} from "../apps/client/dist/types/app/shared-artifacts/model.js";
import { textEditorCopy } from "../apps/client/dist/types/app/shared-form/persistent-editor-model.js";
import { parseOrganizationShare as parseTextSnapshot } from "../apps/client/dist/types/app/organization-http.js";

const scope = { organizationId: "garden-second", userId: "staff-user" };
const mail = JSON.stringify({ subject: "園庭開放の中止について", body: "保護者の皆さまへ\n本日の園庭開放は中止です。" });
const seisaku = JSON.stringify({ title: "紙皿のお面", materials: "紙皿", preparation: "", steps: "切る", duration: "30分", aim: "", safety_notes: "", how_to_play: "", arrangement: "" });

function share(overrides = {}) {
  return {
    id: "share-1", organization_id: scope.organizationId, feature_id: "mail", visibility: "organization", status: "active",
    content: mail, file_ids: [], author_display: { kind: "active", name: "山田" }, viewer_is_author: false,
    created_at: "2026-12-01T03:00:00.000Z", retention_expires_at: "2027-12-01T03:00:00.000Z", ...overrides,
  };
}

function fixture(respond) {
  const calls = [];
  const request = async (path, init = {}) => {
    calls.push({ path, init });
    if (path === "/api/auth/get-session") return Response.json({ status: "authenticated", user: { id: scope.userId, name: "職員", email: "staff@example.test" } });
    if (path === "/api/v1/organizations") return Response.json({ userId: scope.userId, organizations: [{ id: "garden-first", name: "先頭園", slug: "first", role: "owner", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } }, { id: scope.organizationId, name: "二番目園", slug: "second", role: "member", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } }] });
    return respond(path, init);
  };
  return { request, calls, apiCalls: () => calls.filter((call) => call.path.startsWith("/api/v1/") && call.path !== "/api/v1/organizations") };
}

test("共有snapshotは機能IDと作成者判定を検査し、退園した作成者を本人扱いにしない", () => {
  assert.equal(parseTextSnapshot(share(), scope.organizationId)?.feature_id, "mail");
  assert.equal(parseTextSnapshot(share({ feature_id: undefined }), scope.organizationId), null);
  assert.equal(parseTextSnapshot(share({ feature_id: "illust" }), scope.organizationId), null);
  assert.equal(parseTextSnapshot(share({ viewer_is_author: undefined }), scope.organizationId), null);
  assert.equal(parseTextSnapshot(share({ viewer_is_author: true, author_display: { kind: "left", name: null } }), scope.organizationId), null);
  assert.equal(parseTextSnapshot(share({ viewer_is_author: true, status: "revoked", content: null }), scope.organizationId), null);
  assert.equal(parseTextSnapshot(share({ feature_id: "seisaku" }), scope.organizationId), null, "機能IDと本文の形が食い違えば拒否する");
  assert.equal(parseTextSnapshot(share({ organization_id: "garden-first" }), scope.organizationId), null);
});

test("一覧は表示中の園へカーソルつきで問い合わせ、続きの位置を返す", async () => {
  const f = fixture(() => Response.json({ items: [share(), share({ id: "share-2", feature_id: "seisaku", content: seisaku, visibility: "administrators", viewer_is_author: true })], next_cursor: "MjAyNi0xMi0wMVQwMzowMDowMC4wMDBafHNoYXJlLTI" }));
  const result = await fetchSharedArtifactPage(f.request, scope, "abc_-12");
  assert.equal(result.kind, "ready");
  assert.deepEqual(result.value.items.map((item) => item.id), ["share-1", "share-2"]);
  assert.equal(result.value.nextCursor, "MjAyNi0xMi0wMVQwMzowMDowMC4wMDBafHNoYXJlLTI");
  const [call] = f.apiCalls();
  assert.equal(call.path, "/api/v1/organizations/garden-second/shared-artifacts?cursor=abc_-12");
  assert.equal(call.init.method, "GET");
  assert.equal(call.init.headers["X-Minori-Organization-Id"], scope.organizationId);
  assert.equal(call.init.body, undefined);
});

test("一覧に解除済み・他園・壊れた項目が混ざれば表示しない", async () => {
  for (const item of [share({ status: "revoked", content: null }), share({ organization_id: "garden-first" }), share({ content: "{}" })]) {
    const f = fixture(() => Response.json({ items: [share(), item], next_cursor: null }));
    assert.deepEqual(await fetchSharedArtifactPage(f.request, scope, null), { kind: "error", reason: "invalid" });
  }
  const tooMany = fixture(() => Response.json({ items: Array.from({ length: 21 }, (_, n) => share({ id: `share-${n}` })), next_cursor: null }));
  assert.deepEqual(await fetchSharedArtifactPage(tooMany.request, scope, null), { kind: "error", reason: "invalid" });
});

test("権限なし・未接続・Session切れを区別し、所属外の園には本文のHTTPを送らない", async () => {
  const notFound = fixture(() => Response.json({ code: "CONTENT_NOT_FOUND" }, { status: 404 }));
  assert.deepEqual(await fetchSharedArtifactPage(notFound.request, scope, null), { kind: "error", reason: "not_found" });
  const unavailable = fixture(() => Response.json({ code: "CONTENT_UNAVAILABLE" }, { status: 503 }));
  assert.deepEqual(await fetchSharedArtifactPage(unavailable.request, scope, null), { kind: "error", reason: "unavailable" });
  const outside = fixture(() => Response.json({ items: [], next_cursor: null }));
  assert.deepEqual(await fetchSharedArtifactPage(outside.request, { ...scope, organizationId: "garden-other" }, null), { kind: "error", reason: "forbidden" });
  assert.deepEqual(outside.apiCalls(), []);
  const calls = [];
  const expired = async (path) => { calls.push(path); return new Response(null, { status: 401 }); };
  assert.deepEqual(await fetchSharedArtifactPage(expired, scope, null), { kind: "error", reason: "unauthorized" });
  assert.deepEqual(calls, ["/api/auth/get-session"]);
});

test("1件の取得は同じIDの有効な共有だけを返す", async () => {
  const f = fixture(() => Response.json(share()));
  assert.equal((await fetchSharedArtifact(f.request, scope, "share-1")).kind, "ready");
  assert.equal(f.apiCalls()[0].path, "/api/v1/shared-artifacts/share-1");
  const other = fixture(() => Response.json(share({ id: "share-9" })));
  assert.deepEqual(await fetchSharedArtifact(other.request, scope, "share-1"), { kind: "error", reason: "invalid" });
  const hidden = fixture(() => Response.json({ code: "CONTENT_NOT_FOUND" }, { status: 404 }));
  assert.deepEqual(await fetchSharedArtifact(hidden.request, scope, "share-1"), { kind: "error", reason: "not_found" });
});

test("解除は理由なしのDELETEを冪等キーつきで送り、解除済みの応答だけを成功にする", async () => {
  const f = fixture(() => Response.json(share({ status: "revoked", content: null })));
  assert.deepEqual(await revokeSharedArtifact(f.request, scope, "share-1", "revoke-key-000000001"), { kind: "revoked" });
  const [call] = f.apiCalls();
  assert.equal(call.path, "/api/v1/shared-artifacts/share-1");
  assert.equal(call.init.method, "DELETE");
  assert.equal(call.init.body, "{}");
  assert.equal(call.init.headers["Idempotency-Key"], "revoke-key-000000001");
  const stillActive = fixture(() => Response.json(share()));
  assert.deepEqual(await revokeSharedArtifact(stillActive.request, scope, "share-1", "revoke-key-000000002"), { kind: "error", reason: "unknown" });
  let deleted = false;
  const sessionLost = fixture((path, init) => { deleted ||= init.method === "DELETE"; return Response.json(share({ status: "revoked", content: null })); });
  const flaky = async (path, init) => (deleted && path === "/api/v1/organizations" ? new Response(null, { status: 503 }) : sessionLost.request(path, init));
  assert.deepEqual(await revokeSharedArtifact(flaky, scope, "share-1", "revoke-key-000000004"), { kind: "error", reason: "unknown" }, "解除後の再確認に失敗したら、解除済みかもしれないと伝える");
  const refused = fixture(() => Response.json({ code: "CONTENT_NOT_FOUND" }, { status: 404 }));
  assert.deepEqual(await revokeSharedArtifact(refused.request, scope, "share-1", "revoke-key-000000003"), { kind: "error", reason: "not_found" });
});

test("作成者・公開範囲・項目・コピーを読みやすい形にする", () => {
  assert.equal(sharedArtifactAuthorLabel({ kind: "left", name: null }), "退園済み");
  assert.equal(sharedArtifactAuthorLabel({ kind: "deleted", name: null }), "退会済み");
  assert.equal(sharedArtifactAuthorLabel({ kind: "active", name: "山田" }), "山田");
  assert.equal(sharedArtifactVisibilityLabel("organization"), "園全員");
  assert.equal(sharedArtifactVisibilityLabel("administrators"), "園長（管理者）と副管理者のみ");
  const view = sharedArtifactView(parseTextSnapshot(share(), scope.organizationId));
  assert.equal(view.kind, "sections");
  assert.deepEqual(view.sections.map((section) => section.label), ["件名", "本文"]);
  assert.equal(sharedArtifactTitle(view), "園庭開放の中止について");
  const copies = sharedArtifactCopies("mail", view.sections);
  assert.deepEqual(copies.fields.map(({ label, text }) => [label, text]), [["件名", "園庭開放の中止について"], ["本文", "保護者の皆さまへ\n本日の園庭開放は中止です。"]]);
  assert.deepEqual(copies.whole, { text: "園庭開放の中止について\n\n保護者の皆さまへ\n本日の園庭開放は中止です。", everyField: true });
  assert.deepEqual(sharedArtifactCopies("mail", view.sections.slice(0, 1)).fields, []);
  assert.equal(sharedArtifactTitle(sharedArtifactView(parseTextSnapshot(share({ content: JSON.stringify({ subject: "あ".repeat(50), body: "" }) }), scope.organizationId))), `${"あ".repeat(40)}…`);
  assert.equal(sharedArtifactTitle({ kind: "unreadable" }), null);
});

test("共有した絵本は、1冊ごとのコピーにも確かめたページのリンクを含め、一覧の題は書名だけにする", () => {
  const [{ books }] = EHON_FIXTURES;
  const content = JSON.stringify({ books, note: "" });
  const view = sharedArtifactView({ feature_id: "ehon", content });
  const { whole, fields } = sharedArtifactCopies("ehon", view.sections);
  assert.deepEqual(fields.map(({ label }) => label), ["1冊目", "2冊目"]);
  for (const [index, { title, source_url: url }] of books.entries()) {
    assert.ok(fields[index].text.startsWith(`書名：${title}\n`) && fields[index].text.endsWith(`\n確かめたページ：${url}`), fields[index].text);
    assert.ok(whole.text.includes(fields[index].text), whole.text);
  }
  assert.equal(sharedArtifactTitle(view), books[0].title);
});

test("どの App でも、共有の画面からの全体のコピーは、作成画面の全体のコピーと同じ文になる", () => {
  const drafts = [
    ...TEXT_FIELD_FEATURE_IDS.flatMap((featureId) => [[], TEXT_BLANK_FIELDS[featureId]].map((blank) => ({
      featureId, draft: Object.fromEntries(TEXT_FIELDS[featureId].map((field) => [field, blank.includes(field) ? "" : `${featureId}の${field}`])),
    }))),
    ...GEKI_FIXTURES.map(({ draft }) => ({ featureId: "geki", draft })),
    ...EHON_FIXTURES.map(({ books }) => ({ featureId: "ehon", draft: { books, note: "ehonのnote" } })),
  ];
  assert.deepEqual([...new Set(drafts.map(({ featureId }) => featureId))].sort(), [...TEXT_FEATURE_IDS].sort());
  for (const { featureId, draft } of drafts) {
    const content = JSON.stringify(draft);
    const { sections } = sharedArtifactView({ feature_id: featureId, content });
    assert.equal(sharedArtifactCopies(featureId, sections).whole.text, textEditorCopy(featureId, content), featureId);
  }
});

const [routes, listRoute, detailRoute, components] = await Promise.all([
  "routes.ts", "routes/shared.tsx", "routes/shared-artifact.tsx", "shared-artifacts/components.tsx",
].map((file) => readFile(new URL(`../apps/client/app/${file}`, import.meta.url), "utf8")));

test("園の共有の一覧と詳細の route を持ち、元の会話やAI結果へのリンクを出さない", () => {
  assert.match(routes, /route\("shared", "routes\/shared\.tsx"\)/u);
  assert.match(routes, /route\("shared\/:shareId", "routes\/shared-artifact\.tsx"\)/u);
  assert.doesNotMatch(components, /\/runs\/|\/ai\/|sourceRunId|draft_id|run_id/u);
  assert.doesNotMatch(components, /dangerouslySetInnerHTML/u);
  assert.match(components, /<TextResultSections sections=\{view\.sections\} \/>/u, "本文はAI結果の詳細と同じ部品で表示する");
});

test("解除は作成者本人のときだけ出し、空・読込中・失敗・権限なしを区別する", () => {
  assert.match(components, /share\.viewer_is_author \? <RevokeControl/u);
  for (const copy of ["まだ共有はありません", "共有を読み込んでいます…", "園の共有に接続できません", "権限がありません", "共有を解除しました"]) {
    assert.match(`${components}\n${listRoute}\n${detailRoute}`, new RegExp(copy, "u"));
  }
});
