import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

import fc from "fast-check";
import { Miniflare } from "miniflare";

import { createInvitationRouter } from "../dist/transport/tenancy/invitation-router.js";
import { fuzzOptions } from "../../../tests/helpers/fuzz-runs.mjs";
import { edgeKeys, readStateCharts, unionLiterals } from "../../../tests/helpers/state-chart.mjs";

const ORIGIN = "http://minori.test";
const START = 1_800_000_000_000;
const RESEND_WAIT_MS = 60_001;
const TTL_MS = 7 * 24 * 60 * 60 * 1_000;
const MIGRATION_DIRECTORY = new URL("../../../packages/db/drizzle/", import.meta.url);
const CHART_URL = new URL("../../../docs/harness/state-charts/invitation.md", import.meta.url);
const TERMINAL = new Set(["accepted", "revoked"]);
const ACTOR_HEADER = "x-test-actor";

async function applyMigrations(database) {
  for (const name of (await readdir(MIGRATION_DIRECTORY)).filter((value) => value.endsWith(".sql")).sort()) {
    const migration = await readFile(new URL(name, MIGRATION_DIRECTORY), "utf8");
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await database.prepare(statement).run();
    }
  }
}

async function createEnvironment(t) {
  const name = `invitation-property-${crypto.randomUUID()}`;
  const miniflare = new Miniflare({
    workers: [{
      config: {
        name,
        type: "worker",
        compatibilityDate: "2026-09-22",
        compatibilityFlags: ["nodejs_compat"],
        manifest: {
          mainModule: "index.js",
          modulesRoot: process.cwd(),
          modules: { "index.js": { type: "esm", contents: "export default { fetch() { return new Response('ok') } }" } },
        },
        env: { DB: { type: "d1", name } },
      },
    }],
  });
  t.after(() => miniflare.dispose());
  const database = await miniflare.getD1Database("DB");
  await applyMigrations(database);
  const clock = { now: START };
  const deliveries = [];
  const router = createInvitationRouter({
    getVerifiedSession: async (request) => {
      const userId = request.headers.get(ACTOR_HEADER);
      return userId === null ? null : { sessionId: `session-${userId}`, userId };
    },
    isTrustedOrigin: (request) => request.headers.get("origin") === ORIGIN,
    readJson: async (request) => JSON.parse(await request.text()),
    readBody: async (request) => { const text = await request.text(); return text.length === 0 ? { kind: "absent" } : { kind: "json", value: JSON.parse(text) }; },
    deliverInvitation: async (delivery) => { deliveries.push(delivery); },
    now: () => clock.now,
  });
  return { database, router, clock, deliveries };
}

async function createScenario(environment, index) {
  const { database, clock } = environment;
  const suffix = `${index}-${crypto.randomUUID().slice(0, 8)}`;
  const ids = {
    garden: `garden-${suffix}`,
    owner: `owner-${suffix}`,
    recipient: `recipient-${suffix}`,
    email: `recipient-${suffix}@example.test`,
  };
  const now = clock.now;
  await database.batch([
    database.prepare("INSERT INTO user (id,name,email,email_verified,created_at,updated_at) VALUES (?,?,?,1,?,?), (?,?,?,1,?,?)")
      .bind(ids.owner, "Owner", `owner-${suffix}@example.test`, now, now, ids.recipient, "Recipient", ids.email, now, now),
    database.prepare("INSERT INTO organization (id,name,slug,created_at) VALUES (?,?,?,?)").bind(ids.garden, "Garden", ids.garden, now),
    database.prepare("INSERT INTO organization_states (organization_id,status,version,created_at_ms,updated_at_ms) VALUES (?,'active',1,?,?)").bind(ids.garden, now, now),
    database.prepare("INSERT INTO member (id,organization_id,user_id,role,created_at) VALUES (?,?,?,'owner',?)").bind(`member-${ids.owner}`, ids.garden, ids.owner, now),
    database.prepare("INSERT INTO membership_states (member_id,organization_id,user_id,status,version,created_at_ms,updated_at_ms) VALUES (?,?,?,'active',1,?,?)").bind(`member-${ids.owner}`, ids.garden, ids.owner, now, now),
    database.prepare("INSERT INTO session (id,expires_at,token,created_at,updated_at,user_id) VALUES (?,?,?,?,?,?), (?,?,?,?,?,?)")
      .bind(`session-${ids.owner}`, now + 10 * TTL_MS, `token-${ids.owner}`, now, now, ids.owner, `session-${ids.recipient}`, now + 10 * TTL_MS, `token-${ids.recipient}`, now, now, ids.recipient),
  ]);
  return ids;
}

async function call(environment, userId, path, { method = "POST", body, database = environment.database } = {}) {
  const { router, clock } = environment;
  await database.prepare("UPDATE session SET updated_at = ? WHERE user_id = ?").bind(clock.now, userId).run();
  const headers = new Headers({ origin: ORIGIN, "idempotency-key": `operation-${crypto.randomUUID()}`, [ACTOR_HEADER]: userId });
  if (body !== undefined) headers.set("content-type", "application/json");
  const response = await router.request(new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), undefined, { DB: database });
  return { status: response.status, body: await response.json().catch(() => null) };
}

async function observe(environment, ids) {
  const invitation = await environment.database.prepare("SELECT id, status FROM tenant_invitations WHERE organization_id = ?").bind(ids.garden).first();
  const members = await environment.database.prepare("SELECT COUNT(*) AS count FROM member WHERE organization_id = ? AND user_id = ?").bind(ids.garden, ids.recipient).first();
  return { id: invitation?.id ?? null, status: invitation?.status ?? null, memberCount: members.count };
}

const operation = fc.oneof(
  { weight: 3, arbitrary: fc.constant({ kind: "resend" }) },
  { weight: 3, arbitrary: fc.constant({ kind: "acceptLatest" }) },
  { weight: 2, arbitrary: fc.constant({ kind: "acceptOld" }) },
  { weight: 1, arbitrary: fc.constant({ kind: "revoke" }) },
  { weight: 2, arbitrary: fc.constant({ kind: "expire" }) },
);

async function runSequence(environment, index, operations, allowedEdges, observed) {
  const ids = await createScenario(environment, index);
  const created = await call(environment, ids.owner, `/organizations/${ids.garden}/invitations`, { body: { email: ids.email, role: "member" } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const invitationId = created.body.id;
  const tokens = [environment.deliveries.at(-1).token];
  let issuedAt = environment.clock.now;
  let previous = await observe(environment, ids);
  assert.equal(previous.status, "pending");
  observed.add(`[*]->${previous.status}`);

  for (const op of operations) {
    const expiredBefore = environment.clock.now - issuedAt >= TTL_MS;
    let response = null;
    if (op.kind === "expire") environment.clock.now += TTL_MS + 1;
    if (op.kind === "resend") {
      environment.clock.now += RESEND_WAIT_MS;
      const deliveriesBefore = environment.deliveries.length;
      response = await call(environment, ids.owner, `/invitations/${invitationId}/resend`);
      if (response.status === 202) {
        assert.equal(environment.deliveries.length, deliveriesBefore + 1);
        tokens.push(environment.deliveries.at(-1).token);
        issuedAt = environment.clock.now;
      }
    }
    if (op.kind === "revoke") response = await call(environment, ids.owner, `/invitations/${invitationId}`, { method: "DELETE" });
    if (op.kind === "acceptLatest") response = await call(environment, ids.recipient, `/invitations/${invitationId}/accept`, { body: { token: tokens.at(-1) } });
    if (op.kind === "acceptOld" && tokens.length > 1) {
      response = await call(environment, ids.recipient, `/invitations/${invitationId}/accept`, { body: { token: tokens[0] } });
      assert.ok(response.status >= 400, `古いリンクで受け入れできた: ${response.status}`);
    }

    const current = await observe(environment, ids);
    const expiredNow = environment.clock.now - issuedAt >= TTL_MS;
    assert.equal(current.id, invitationId, "招待IDが変わった");
    assert.ok(current.memberCount <= 1, "二重参加した");
    if (current.status !== previous.status) {
      const edge = `${previous.status}->${current.status}`;
      observed.add(edge);
      assert.ok(allowedEdges.has(edge), `図にない遷移 ${edge}（操作 ${op.kind}）`);
    }
    if (TERMINAL.has(previous.status)) assert.equal(current.status, previous.status, `終端 ${previous.status} から動いた`);
    assert.equal(current.memberCount === 1, current.status === "accepted", "参加と招待の状態が食い違う");
    if (op.kind === "acceptLatest" && response.status === 200) {
      assert.equal(previous.status, "pending");
      assert.equal(expiredBefore, false, "期限切れの招待で受け入れできた");
    }
    if (op.kind === "acceptLatest" && previous.status === "pending" && !expiredBefore) {
      assert.equal(response.status, 200, `招待中・期限内・最新リンクの受け入れが失敗: ${JSON.stringify(response.body)}`);
    }
    if (op.kind === "resend" && !TERMINAL.has(previous.status)) {
      assert.equal(response.status, 202, `招待中・期限切れの再送が失敗: ${JSON.stringify(response.body)}`);
      assert.equal(current.status, "pending");
      assert.equal(expiredNow, false);
    }
    if (op.kind === "resend" && TERMINAL.has(previous.status)) assert.ok(response.status >= 400, `終端の再送が成功: ${response.status}`);
    previous = current;
  }
}

test("図の状態は InvitationStatus と一致する", async () => {
  const [chart] = await readStateCharts(CHART_URL);
  const source = await readFile(new URL("../src/domain/tenancy/invitation-service.ts", import.meta.url), "utf8");
  assert.deepEqual([...chart.states.keys()].sort(), unionLiterals(source, "InvitationStatus"));
});

test("ランダムな操作列で、招待の状態は図の辺に沿って変わり、二重参加・古いリンクの受け入れ・終端からの復帰が起きない", async (t) => {
  const [chart] = await readStateCharts(CHART_URL);
  const allowedEdges = new Set(edgeKeys(chart.edges));
  const environment = await createEnvironment(t);
  const observed = new Set();
  let index = 0;
  await fc.assert(fc.asyncProperty(fc.array(operation, { minLength: 1, maxLength: 8 }), async (operations) => {
    index += 1;
    await runSequence(environment, index, operations, allowedEdges, observed);
  }), fuzzOptions({
    numRuns: 40,
    examples: [
      [[{ kind: "acceptLatest" }]],
      [[{ kind: "revoke" }]],
      [[{ kind: "resend" }, { kind: "acceptOld" }, { kind: "acceptLatest" }]],
      [[{ kind: "expire" }, { kind: "acceptLatest" }, { kind: "resend" }, { kind: "acceptLatest" }]],
      [[{ kind: "expire" }, { kind: "acceptLatest" }, { kind: "revoke" }, { kind: "resend" }]],
    ],
  }));
  const expected = edgeKeys(chart.edges, { includeTerminals: true })
    .filter((edge) => !edge.endsWith("->[*]"))
    .filter((edge) => { const [from, to] = edge.split("->"); return from !== to; });
  for (const edge of expected) {
    assert.ok(observed.has(edge), `${edge} を一度も観測していない（生成の偏り）: ${[...observed].join(", ")}`);
  }
});

function serializedInterleaving(scheduler) {
  let live = 0;
  let onQuiescent = null;
  const settle = () => {
    if (onQuiescent === null || scheduler.count() !== live) return;
    const resolve = onQuiescent;
    onQuiescent = null;
    resolve();
  };
  const gate = (label) => {
    const released = scheduler.schedule(Promise.resolve(), label);
    settle();
    return released;
  };
  const statement = (inner, label) => ({
    inner,
    bind: (...values) => statement(inner.bind(...values), label),
    first: async (...args) => { await gate(label); return inner.first(...args); },
    all: async () => { await gate(label); return inner.all(); },
    run: async () => { await gate(label); return inner.run(); },
    raw: async (...args) => { await gate(label); return inner.raw(...args); },
  });
  const database = (inner, actor) => ({
    prepare: (sql) => statement(inner.prepare(sql), `${actor}: ${sql.replace(/\s+/gu, " ").slice(0, 60)}`),
    batch: async (statements) => {
      await gate(`${actor}: batch(${statements.length})`);
      return inner.batch(statements.map((item) => item.inner));
    },
  });
  const launch = async (actor, task) => {
    live += 1;
    try {
      await gate(`${actor}: start`);
      return await task();
    } finally {
      live -= 1;
      settle();
    }
  };
  const quiescent = () => new Promise((resolve) => { onQuiescent = resolve; settle(); });
  const drive = async (tasks) => {
    const results = Promise.all(tasks);
    await quiescent();
    while (live > 0) {
      await scheduler.waitNext(1);
      await quiescent();
    }
    return results;
  };
  return { database, launch, drive };
}

const CONCURRENT_OUTCOMES = {
  accept: new Set(["200 accepted", "403 invalid_or_wrong_account", "409 accepted", "409 revoked", "409 already_member", "409 unknown"]),
  resend: new Set(["202 pending", "409 accepted", "409 revoked", "409 unknown", "429 INVITATION_RATE_LIMITED"]),
  revoke: new Set(["200 revoked", "409 accepted", "409 revoked", "409 unknown"]),
};
const CONCURRENT_SUCCESS = { accept: "200 accepted", resend: "202 pending", revoke: "200 revoked" };

function outcomeOf(response) {
  return `${response.status} ${response.body?.state ?? response.body?.status ?? response.body?.code}`;
}

const concurrentKind = fc.constantFrom(...Object.keys(CONCURRENT_OUTCOMES));

test("同時に届いた受け入れ・再送・取消をどの順に処理しても、二重参加・古いリンクの受け入れ・取消後の参加が起きない", async (t) => {
  const environment = await createEnvironment(t);
  let index = 0;
  await fc.assert(fc.asyncProperty(fc.scheduler(), fc.array(concurrentKind, { minLength: 2, maxLength: 4 }), async (scheduler, kinds) => {
    index += 1;
    const ids = await createScenario(environment, `concurrent-${index}`);
    const created = await call(environment, ids.owner, `/organizations/${ids.garden}/invitations`, { body: { email: ids.email, role: "member" } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const invitationId = created.body.id;
    const issuedToken = environment.deliveries.at(-1).token;
    const deliveriesBefore = environment.deliveries.length;
    environment.clock.now += RESEND_WAIT_MS;

    const interleaving = serializedInterleaving(scheduler);
    const requests = kinds.map((kind, position) => {
      const actor = `${kind}#${position}`;
      const database = interleaving.database(environment.database, actor);
      return interleaving.launch(actor, async () => {
        if (kind === "accept") return { kind, ...(await call(environment, ids.recipient, `/invitations/${invitationId}/accept`, { body: { token: issuedToken }, database })) };
        if (kind === "resend") return { kind, ...(await call(environment, ids.owner, `/invitations/${invitationId}/resend`, { database })) };
        return { kind, ...(await call(environment, ids.owner, `/invitations/${invitationId}`, { method: "DELETE", database })) };
      });
    });
    const responses = await interleaving.drive(requests);

    for (const response of responses) {
      assert.ok(CONCURRENT_OUTCOMES[response.kind].has(outcomeOf(response)), `${response.kind} の想定外の応答: ${JSON.stringify(response)}`);
    }
    const succeeded = (kind) => responses.filter((response) => response.kind === kind && outcomeOf(response) === CONCURRENT_SUCCESS[kind]).length;
    const accepted = succeeded("accept");
    const resent = succeeded("resend");
    const revoked = succeeded("revoke");
    const current = await observe(environment, ids);
    assert.ok(accepted <= 1 && revoked <= 1, `受け入れ ${accepted} 件・取消 ${revoked} 件が成功した`);
    assert.equal(current.memberCount === 1, current.status === "accepted", "参加と招待の状態が食い違う");
    assert.equal(current.status === "accepted", accepted === 1, `受け入れの成功 ${accepted} 件と状態 ${current.status} が食い違う`);
    assert.equal(current.status === "revoked", revoked === 1, `取消の成功 ${revoked} 件と状態 ${current.status} が食い違う`);
    assert.ok(!(accepted === 1 && resent > 0), "再送で無効になったはずの最初のリンクで受け入れできた");
    assert.equal(environment.deliveries.length - deliveriesBefore, resent, "再送の成功と送信の数が食い違う");
  }), fuzzOptions({ numRuns: 10 }));
});
