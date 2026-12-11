import assert from "node:assert/strict";
import test from "node:test";

import { decodeExportJob } from "../packages/contracts/dist/index.js";
import { exportFilename, requestExport } from "../apps/client/dist/types/app/exports/model.js";

const JOB = { id: "export-1", status: "completed", expires_at: "2027-01-15T08:00:00.000Z" };

function recorder(responses) {
  const calls = [];
  const request = async (path, init = {}) => {
    calls.push({ path, init });
    return responses.shift()();
  };
  return { request, calls };
}

test("T-EXPORT-01: 書き出しの Job は形が正しいときだけ受け取る", () => {
  assert.deepEqual(decodeExportJob(JOB), JOB);
  assert.equal(decodeExportJob({ ...JOB, status: "pending" }), null);
  assert.equal(decodeExportJob({ ...JOB, extra: 1 }), null);
  assert.equal(decodeExportJob({ ...JOB, expires_at: "2027-01-15" }), null);
  assert.equal(decodeExportJob({ ...JOB, id: "../escape" }), null);
});

test("T-EXPORT-01: 受付から配信までを同じキーで呼び、ファイル名は決まった形だけ使う", async () => {
  const markdown = "# minori 書き出し\n";
  const ok = recorder([
    () => Response.json(JOB, { status: 202 }),
    () => new Response(markdown, { headers: { "content-type": "text/markdown; charset=utf-8", "content-disposition": 'attachment; filename="minori-history-20270115T070000Z.md"' } }),
  ]);
  const result = await requestExport("garden-a", "own_history", "markdown", "export-key-0000001", ok.request);
  assert.equal(result.kind, "ready");
  assert.equal(result.file.filename, "minori-history-20270115T070000Z.md");
  assert.equal(await result.file.blob.text(), markdown);
  assert.equal(ok.calls[0].path, "/api/v1/exports");
  assert.equal(ok.calls[0].init.method, "POST");
  assert.equal(ok.calls[0].init.headers["idempotency-key"], "export-key-0000001");
  assert.deepEqual(JSON.parse(ok.calls[0].init.body), { organization_id: "garden-a", scope: "own_history", format: "markdown" });
  assert.equal(ok.calls[1].path, "/api/v1/exports/export-1");

  assert.equal(exportFilename('attachment; filename="../../evil.md"', "markdown"), "minori-export.md");
  assert.equal(exportFilename(null, "json"), "minori-export.json");
  assert.equal(exportFilename('attachment; filename="minori-history-20270115T070000Z.md"', "json"), "minori-export.json");
});

test("T-EXPORT-01: 権限なし・期限切れ・量や回数の超過・形式違いを、エラーコードで区別する", async () => {
  const failure = (status, code) => () => Response.json({ code, message: "" }, { status });
  const cases = [
    [[failure(401, "VERIFIED_SESSION_REQUIRED")], "signed_out"],
    [[() => new Response(null, { status: 401 })], "signed_out"],
    [[failure(403, "EXPORT_FORBIDDEN")], "forbidden"],
    [[failure(403, "UNTRUSTED_ORIGIN")], "unavailable"],
    [[failure(409, "IDEMPOTENCY_PAYLOAD_CONFLICT")], "unavailable"],
    [[failure(429, "EXPORT_QUOTA_EXCEEDED")], "quota_exceeded"],
    [[() => Response.json(JOB, { status: 202 }), failure(404, "EXPORT_NOT_FOUND")], "expired"],
    [[() => Response.json(JOB, { status: 202 }), failure(409, "EXPORT_TOO_LARGE")], "too_large"],
    [[() => Response.json(JOB, { status: 202 }), failure(409, "AUTHORIZATION_CHANGED")], "authorization_changed"],
    [[() => Response.json(JOB, { status: 202 }), failure(403, "EXPORT_MEMBERSHIP_CHANGED")], "authorization_changed"],
    [[() => Response.json(JOB, { status: 202 }), failure(503, "EXPORT_UNAVAILABLE")], "unavailable"],
    [[() => Response.json({ ...JOB, status: "running" }, { status: 202 })], "unavailable"],
    [[() => Response.json(JOB, { status: 202 }), () => new Response("<html>", { headers: { "content-type": "text/html" } })], "unavailable"],
  ];
  for (const [responses, expected] of cases) {
    assert.deepEqual(await requestExport("garden-a", "organization_management", "json", "export-key-0000002", recorder(responses).request), { kind: expected });
  }
});
