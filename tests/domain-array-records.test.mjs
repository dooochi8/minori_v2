import assert from "node:assert/strict";
import test from "node:test";

import {
  AiInputRetentionError,
  createAiInputRetentionService,
} from "../apps/api/dist/domain/ai/input-retention.js";
import { createDurableRunCancellation } from "../apps/api/dist/domain/ai/run-cancellation.js";
import {
  FileLifecycleError,
  createFileLifecycleService,
} from "../apps/api/dist/domain/files/lifecycle.js";
import {
  FileMaintenanceError,
  createFileMaintenanceService,
} from "../apps/api/dist/domain/files/maintenance.js";

function fakeDatabase({ first = () => null, all = () => ({ success: true, results: [] }), batch } = {}) {
  return {
    prepare(sql) {
      const statement = {
        bind: () => statement,
        first: async () => first(sql),
        all: async () => all(sql),
        run: async () => ({ success: true, meta: { changes: 0 } }),
      };
      return statement;
    },
    batch: async (statements) => batch(statements),
  };
}

const unusedBucket = {
  delete: async () => assert.fail("R2 must not be touched"),
};

function hasCode(errorClass, code) {
  return (error) => error instanceof errorClass && error.code === code;
}

const retentionNow = "2026-12-15T00:00:00.000Z";

function retentionService(database) {
  return createAiInputRetentionService({ database }, { now: () => retentionNow });
}

const tombstoneLedgerPresent = (sql) => (sql.includes("sqlite_master") ? { present: 1 } : null);

test("AI 入力の保持期限処理は、依頼・カーソル・保存行が配列なら弾く", async () => {
  const database = fakeDatabase({ first: tombstoneLedgerPresent });
  await assert.rejects(retentionService(database).run([]), hasCode(AiInputRetentionError, "invalid_input"));
  await assert.rejects(
    retentionService(database).run({ organizationId: "org-a", cursor: [] }),
    hasCode(AiInputRetentionError, "invalid_input"),
  );

  await assert.rejects(
    retentionService(fakeDatabase({ first: () => [] })).run({ organizationId: "org-a" }),
    hasCode(AiInputRetentionError, "storage_unavailable"),
  );
  await assert.rejects(
    retentionService(fakeDatabase({ first: tombstoneLedgerPresent, all: () => [] })).run({ organizationId: "org-a" }),
    hasCode(AiInputRetentionError, "storage_unavailable"),
  );

  const arrayRows = fakeDatabase({
    first: tombstoneLedgerPresent,
    all: () => ({ success: true, results: [[]] }),
  });
  await assert.rejects(
    retentionService(arrayRows).run({ organizationId: "org-a", limit: 1 }),
    (error) =>
      error instanceof AiInputRetentionError &&
      error.code === "storage_unavailable" &&
      error.progress?.skipped === 1,
  );
  assert.deepEqual(await retentionService(arrayRows).run({ organizationId: "org-a", limit: 2 }), {
    scanned: 1,
    purged: 0,
    skipped: 1,
    nextCursor: null,
  });
});

const dueCandidate = {
  run_id: "run-a",
  organization_id: "org-a",
  user_id: "user-a",
  retention_expires_at: "2026-12-01T00:00:00.000Z",
  created_at: "2026-11-01T00:00:00.000Z",
};

test("AI 入力の保持期限処理は、削除の結果や meta が配列なら結果不明として止める", async () => {
  for (const removal of [[], { success: true, meta: [] }]) {
    const database = fakeDatabase({
      first: tombstoneLedgerPresent,
      all: () => ({ success: true, results: [dueCandidate] }),
      batch: () => [{ success: true, meta: { changes: 1 } }, removal],
    });
    await assert.rejects(
      retentionService(database).run({ organizationId: "org-a" }),
      (error) =>
        error instanceof AiInputRetentionError &&
        error.code === "storage_unavailable" &&
        error.outcome === "unknown",
    );
  }
});

const cancellationInput = {
  runId: "run-a",
  organizationId: "org-a",
  userId: "user-a",
  idempotencyKey: "key-a",
  now: "2026-12-15T00:00:00.000Z",
};

function cancellationDatabase(idempotencyRow, runRow) {
  const write = { success: true, results: [], meta: { changes: 0 } };
  const insertIdempotency = write;
  const markCancelled = write;
  const appendCancelledEvent = write;
  const readIdempotency = { success: true, results: [idempotencyRow] };
  const readRunState = { success: true, results: [runRow] };
  return fakeDatabase({
    batch: () => [insertIdempotency, markCancelled, appendCancelledEvent, readIdempotency, readRunState],
  });
}

test("AI Run の取消は、保存された冪等記録や状態の行が配列なら壊れた記録として止まる", async () => {
  await assert.rejects(
    createDurableRunCancellation(cancellationDatabase([], { status: "queued" })).cancel(cancellationInput),
    /stored AI Run cancellation record is invalid/u,
  );
  await assert.rejects(
    createDurableRunCancellation(cancellationDatabase({ run_id: "run-a" }, [])).cancel(cancellationInput),
    /stored AI Run state is invalid/u,
  );
});

const maintenanceNow = 1_800_000_000_000;

function maintenanceService(database) {
  return createFileMaintenanceService({ database, bucket: unusedBucket }, { now: () => maintenanceNow });
}

test("ファイルの保守処理は、カーソルが配列なら弾き、配列の保存行は飛ばしてカーソルにしない", async () => {
  await assert.rejects(
    maintenanceService(fakeDatabase()).run({ cursor: [] }),
    hasCode(FileMaintenanceError, "invalid_input"),
  );

  const arrayRows = fakeDatabase({ all: () => ({ success: true, results: [[]] }) });
  assert.deepEqual(await maintenanceService(arrayRows).run({ limit: 2 }), {
    scanned: 1,
    rejected: 0,
    cleaned: 0,
    skipped: 1,
    failed: 0,
    nextCursor: null,
  });
  await assert.rejects(
    maintenanceService(arrayRows).run({ limit: 1 }),
    hasCode(FileMaintenanceError, "storage_unavailable"),
  );
});

function lifecycleService(database) {
  return createFileLifecycleService({ database, bucket: unusedBucket }, { now: () => maintenanceNow });
}

const deletionRequest = {
  sessionId: "session-a",
  actorUserId: "user-a",
  organizationId: "org-a",
  fileId: "file-a",
  nowEpochMs: maintenanceNow,
};

const activeActorRow = {
  email_verified: 1,
  user_status: "active",
  user_state_version: 1,
  organization_status: "active",
  organization_state_version: 1,
  membership_id: "member-a",
  membership_user_id: "user-a",
  membership_organization_id: "org-a",
  membership_role: "member",
  membership_status: "active",
  membership_state_version: 1,
  session_expires_at: maintenanceNow + 60_000,
  session_created_at: maintenanceNow - 1_000,
  session_updated_at: maintenanceNow - 1_000,
};

test("ファイルの削除・取消・完全削除は、依頼とカーソルが配列なら弾き、配列の保存行は飛ばしてカーソルにしない", async () => {
  const service = lifecycleService(fakeDatabase());
  await assert.rejects(service.requestDeletion([]), hasCode(FileLifecycleError, "invalid_input"));
  await assert.rejects(service.cancelDeletion([]), hasCode(FileLifecycleError, "invalid_input"));
  await assert.rejects(service.purge({ cursor: [] }), hasCode(FileLifecycleError, "invalid_input"));

  const arrayRows = fakeDatabase({ all: () => ({ success: true, results: [[]] }) });
  assert.deepEqual(await lifecycleService(arrayRows).purge({ limit: 2 }), {
    scanned: 1,
    claimed: 0,
    purged: 0,
    failed: 0,
    skipped: 1,
    nextCursor: null,
  });
  await assert.rejects(
    lifecycleService(arrayRows).purge({ limit: 1 }),
    hasCode(FileLifecycleError, "storage_unavailable"),
  );

  const arrayFileRow = fakeDatabase({
    first: (sql) => (sql.includes("FROM session") ? activeActorRow : sql.includes("FROM private_files") ? [] : null),
  });
  await assert.rejects(
    lifecycleService(arrayFileRow).requestDeletion(deletionRequest),
    hasCode(FileLifecycleError, "storage_unavailable"),
  );
});
