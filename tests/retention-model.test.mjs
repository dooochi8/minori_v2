import assert from "node:assert/strict";
import test from "node:test";

import { decodeRetentionPolicy, decodeRetentionPreview } from "../packages/contracts/dist/index.js";
import {
  cancelRetentionChange,
  fetchRetentionPolicy,
  formatRetentionDateTime,
  previewRetentionChange,
  scheduleRetentionChange,
} from "../apps/client/dist/types/app/retention/model.js";

const ORGANIZATION = "garden-a";
const policy = (overrides = {}) => ({
  organization_id: ORGANIZATION, data_type: "conversation", days: 365, options: [30, 90, 180, 365, 730], pending: null, can_change: true, ...overrides,
});

function recorder(respond) {
  const calls = [];
  const request = async (path, init = {}) => {
    calls.push({ path, init });
    return respond(path, init);
  };
  return { request, calls };
}

test("保持期間の読込は園IDと形を検査し、ずれた応答を使わない", async () => {
  const signal = new AbortController().signal;
  const ok = recorder(() => Response.json(policy({ pending: { days: 30, effective_at: "2027-04-08T00:00:00.000Z", requested_at: "2027-04-01T00:00:00.000Z" } })));
  const loaded = await fetchRetentionPolicy(ORGANIZATION, signal, ok.request);
  assert.equal(loaded.kind, "ready");
  assert.equal(loaded.policy.pending.days, 30);
  assert.equal(ok.calls[0].path, "/api/v1/organizations/garden-a/retention-policy");
  assert.equal(ok.calls[0].init.credentials, "same-origin");

  assert.deepEqual(await fetchRetentionPolicy(ORGANIZATION, signal, recorder(() => Response.json(policy({ organization_id: "garden-b" }))).request), { kind: "unavailable" });
  assert.deepEqual(await fetchRetentionPolicy(ORGANIZATION, signal, recorder(() => Response.json(policy({ days: 31 }))).request), { kind: "unavailable" });
  assert.deepEqual(await fetchRetentionPolicy(ORGANIZATION, signal, recorder(() => Response.json({ code: "VERIFIED_SESSION_REQUIRED", message: "" }, { status: 401 })).request), { kind: "signed_out" });
  assert.deepEqual(await fetchRetentionPolicy(ORGANIZATION, signal, recorder(() => Response.json({ code: "ORGANIZATION_NOT_FOUND", message: "" }, { status: 404 })).request), { kind: "unavailable" });
});

test("preview・予約・取消は同じ形の本文とIdempotency-Keyを送り、失敗を区別する", async () => {
  const preview = recorder(() => Response.json({ affected_count: 4, immediate_count: 1, effective_at: "2027-04-08T00:00:00.000Z" }));
  assert.deepEqual(await previewRetentionChange(ORGANIZATION, 30, preview.request), { kind: "ready", preview: { affected_count: 4, immediate_count: 1, effective_at: "2027-04-08T00:00:00.000Z" } });
  assert.equal(preview.calls[0].path, "/api/v1/organizations/garden-a/retention-policy/preview");
  assert.equal(preview.calls[0].init.method, "POST");
  assert.deepEqual(JSON.parse(preview.calls[0].init.body), { data_type: "conversation", days: 30 });
  assert.match(preview.calls[0].init.headers["idempotency-key"], /^[0-9a-f-]{36}$/u);

  const scheduled = recorder(() => Response.json({ effective_at: "2027-04-08T00:00:00.000Z", affected_count: 4 }));
  assert.deepEqual(await scheduleRetentionChange(ORGANIZATION, 30, "change-key-0000000001", scheduled.request), { kind: "scheduled", change: { effective_at: "2027-04-08T00:00:00.000Z", affected_count: 4 } });
  assert.equal(scheduled.calls[0].init.method, "PATCH");
  assert.equal(scheduled.calls[0].init.headers["idempotency-key"], "change-key-0000000001");

  const pending = recorder(() => Response.json({ code: "RETENTION_CHANGE_PENDING", message: "" }, { status: 409 }));
  assert.deepEqual(await scheduleRetentionChange(ORGANIZATION, 30, "change-key-0000000002", pending.request), { kind: "pending" });
  const conflict = recorder(() => Response.json({ code: "RETENTION_CHANGED", message: "" }, { status: 409 }));
  assert.deepEqual(await scheduleRetentionChange(ORGANIZATION, 30, "change-key-0000000003", conflict.request), { kind: "conflict" });
  const forbidden = recorder(() => Response.json({ code: "RETENTION_OWNER_REQUIRED", message: "" }, { status: 403 }));
  assert.deepEqual(await previewRetentionChange(ORGANIZATION, 30, forbidden.request), { kind: "forbidden" });
  assert.deepEqual(await scheduleRetentionChange(ORGANIZATION, 30, "change-key-0000000004", recorder(() => Response.json({ effective_at: "tomorrow", affected_count: 1 })).request), { kind: "unavailable" });

  const cancelled = recorder(() => Response.json({ cancelled: true }));
  assert.deepEqual(await cancelRetentionChange(ORGANIZATION, "cancel-key-0000000001", cancelled.request), { kind: "cancelled" });
  assert.equal(cancelled.calls[0].path, "/api/v1/organizations/garden-a/retention-policy/pending");
  assert.equal(cancelled.calls[0].init.method, "DELETE");
  assert.equal(cancelled.calls[0].init.body, undefined);
  assert.deepEqual(await cancelRetentionChange(ORGANIZATION, "cancel-key-0000000002", recorder(() => Response.json({ cancelled: false })).request), { kind: "nothing_pending" });

  const applying = () => recorder(() => Response.json({ code: "RETENTION_CHANGE_APPLYING", message: "" }, { status: 409 })).request;
  assert.deepEqual(await previewRetentionChange(ORGANIZATION, 30, applying()), { kind: "applying" });
  assert.deepEqual(await scheduleRetentionChange(ORGANIZATION, 30, "change-key-0000000005", applying()), { kind: "applying" });
  assert.deepEqual(await cancelRetentionChange(ORGANIZATION, "cancel-key-0000000003", applying()), { kind: "applying" });
});

test("契約の decoder は予約中と現在が同じ日数や、件数の逆転を受け付けない", () => {
  assert.equal(decodeRetentionPolicy(policy({ pending: { days: 365, effective_at: "2027-04-08T00:00:00.000Z", requested_at: "2027-04-01T00:00:00.000Z" } })), null);
  assert.equal(decodeRetentionPolicy(policy({ pending: { days: 30, effective_at: "2027-04-01T00:00:00.000Z", requested_at: "2027-04-08T00:00:00.000Z" } })), null);
  assert.equal(decodeRetentionPolicy({ ...policy(), extra: true }), null);
  assert.equal(decodeRetentionPreview({ affected_count: 1, immediate_count: 2, effective_at: "2027-04-08T00:00:00.000Z" }), null);
  assert.equal(formatRetentionDateTime("2027-04-08T00:00:00.000Z"), "2027年4月8日 09:00（日本時間）");
});
