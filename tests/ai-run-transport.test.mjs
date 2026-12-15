import assert from "node:assert/strict";
import test from "node:test";

const ai = await import("../apps/api/dist/domain/ai/index.js");
const transport = await import("../apps/api/dist/transport/ai-runs/router.js");

function succeededFixture() {
  const run = {
    ...ai.createRun({
      id: "run-1",
      organizationId: "org-a",
      userId: "user-a",
      featureId: "mail-reply",
    }),
    status: "succeeded",
    settlementStatus: "settled",
    resultReference: "artifact-1",
    outcome: { kind: "completed", code: null },
  };
  return {
    run,
    events: [
      { runId: run.id, sequence: 1, type: "accepted", status: "queued" },
      { runId: run.id, sequence: 2, type: "status", status: "running" },
      { runId: run.id, sequence: 3, type: "completed", status: "succeeded" },
    ],
    latestSequence: 3,
    result: { reference: "artifact-1", content: "synthetic final draft" },
  };
}

function repository(record) {
  return {
    async getRun(runId, { afterSequence, eventLimit }) {
      if (runId !== record.run.id) return null;
      return {
        ...record,
        events: record.events
          .filter((event) => event.sequence > afterSequence)
          .slice(0, eventLimit),
      };
    },
  };
}

async function executedFixture() {
  const providerCalls = [];
  const execution = await ai.executeAiRun({
    run: ai.createRun({
      id: "run-stream",
      organizationId: "org-a",
      userId: "user-a",
      featureId: "mail-reply",
    }),
    input: "synthetic request",
    preconditions: {
      durableAcceptanceConfirmed: true,
      primaryBudgetReserved: true,
    },
    primary: {
      id: "synthetic-provider",
      modelId: "synthetic-model",
      capabilities: new Set(["text", "streaming"]),
      async execute(request) {
        providerCalls.push(request);
        return {
          kind: "succeeded",
          output: "synthetic streamed draft",
          delivery: "streamed",
        };
      },
    },
    requiredCapabilities: new Set(["text", "streaming"]),
    limits: { maxAttempts: 1, maxOutputTokens: 256 },
    authorizeFallback: async () => false,
    commitResult: async () => ({ committed: true, resultReference: "artifact-stream" }),
    confirmSettlement: async () => true,
  });
  return {
    record: {
      run: execution.run,
      events: execution.events,
      latestSequence: execution.events.at(-1).sequence,
      result: {
        reference: "artifact-stream",
        content: execution.output,
      },
    },
    providerCalls,
  };
}

const RUN_ERROR_CODE = /^[A-Z][A-Z0-9_]*$/u;

function assertRunError(body, code) {
  assert.deepEqual(Object.keys(body).sort(), ["code", "message", "request_id"]);
  assert.equal(body.code, code);
  assert.match(body.code, RUN_ERROR_CODE);
  assert.equal(typeof body.message, "string");
  assert.equal(body.message.length > 0, true);
  assert.equal(typeof body.request_id, "string");
  assert.equal(body.request_id.length > 0, true);
  assert.equal(/\s/u.test(body.request_id), false);
}

function publicRunBody(run, result) {
  return {
    run_id: run.id,
    status: run.status,
    organization_id: run.organizationId,
    user_id: run.userId,
    feature_id: run.featureId,
    settlement_status: run.settlementStatus,
    outcome: run.outcome,
    result,
    artifact_ids: [],
  };
}

function parseSse(text) {
  return text
    .trim()
    .split("\n\n")
    .filter(Boolean)
    .map((block) => {
      const lines = block.split("\n");
      return {
        id: Number(lines.find((line) => line.startsWith("id: ")).slice(4)),
        event: lines.find((line) => line.startsWith("event: ")).slice(7),
        data: JSON.parse(lines.find((line) => line.startsWith("data: ")).slice(6)),
      };
    });
}

test("認可済みGETは永続Runの状態と確定結果を返す", async () => {
  const record = succeededFixture();
  const app = transport.createAiRunRouter({
    repository: repository(record),
    authorizeRunAccess: async ({ run }) =>
      run.organizationId === "org-a" && run.userId === "user-a",
  });

  const response = await app.request("/run-1");

  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body, publicRunBody(record.run, {
    reference: "artifact-1",
    content: "synthetic final draft",
  }));
  assert.equal("runId" in body, false);
  assert.equal("settlementStatus" in body, false);
  assert.equal("userId" in body, false);
  assert.equal(body.user_id, record.run.userId);
});

test("GET Runの本文はsnake_caseで、エラーはUPPER_SNAKEのcodeとrequest_idを返す", async () => {
  const record = succeededFixture();
  const app = transport.createAiRunRouter({
    repository: repository(record),
    authorizeRunAccess: async () => true,
  });

  const ok = await (await app.request("/run-1")).json();
  assert.deepEqual(Object.keys(ok).sort(), [
    "artifact_ids",
    "feature_id",
    "organization_id",
    "outcome",
    "result",
    "run_id",
    "settlement_status",
    "status",
    "user_id",
  ]);
  assert.equal(ok.run_id, "run-1");
  assert.equal(ok.organization_id, "org-a");
  assert.equal(ok.feature_id, "mail-reply");
  assert.equal(ok.settlement_status, "settled");
  assert.equal(ok.outcome.kind, "completed");

  const invalid = await app.request("/_bad");
  assert.equal(invalid.status, 400);
  const invalidBody = await invalid.json();
  assertRunError(invalidBody, "INVALID_RUN_ID");

  const missing = await app.request("/missing-run");
  assert.equal(missing.status, 404);
  const missingBody = await missing.json();
  assertRunError(missingBody, "RUN_NOT_FOUND");
  assert.notEqual(invalidBody.request_id, missingBody.request_id);

  const denied = transport.createAiRunRouter({
    repository: repository(record),
    authorizeRunAccess: async () => false,
  });
  const deniedResponse = await denied.request("/run-1");
  assert.equal(deniedResponse.status, 403);
  assertRunError(await deniedResponse.json(), "RUN_ACCESS_DENIED");
});

test("SSE切断後はcursorから同じRunを再開し、Providerを再実行しない", async () => {
  const { record, providerCalls } = await executedFixture();
  const app = transport.createAiRunRouter({
    repository: repository(record),
    authorizeRunAccess: async () => true,
  });

  const firstResponse = await app.request("/run-stream/events");
  assert.equal(firstResponse.status, 200);
  assert.match(firstResponse.headers.get("content-type"), /^text\/event-stream/u);
  const firstReader = firstResponse.body.getReader();
  const firstChunk = await firstReader.read();
  assert.equal(firstChunk.done, false);
  assert.match(new TextDecoder().decode(firstChunk.value), /^id: 1\n/u);
  await firstReader.cancel("synthetic disconnect");

  const resumedResponse = await app.request("/run-stream/events?cursor=1");
  const resumedEvents = parseSse(await resumedResponse.text());
  assert.deepEqual(
    resumedEvents.map((event) => event.id),
    [2, 3, 4],
  );
  assert.equal(resumedEvents.at(-1).event, "completed");

  const finalResponse = await app.request("/run-stream");
  const finalBody = await finalResponse.json();
  assert.equal(finalBody.run_id, "run-stream");
  assert.equal(finalBody.runId, undefined);
  assert.equal(finalBody.status, "succeeded");
  assert.equal(finalBody.organization_id, "org-a");
  assert.equal(finalBody.feature_id, "mail-reply");
  assert.equal(finalBody.settlement_status, "settled");
  assert.equal(finalBody.result.content, "synthetic streamed draft");
  assert.equal(resumedEvents.at(-1).data.runId, "run-stream");
  assert.equal("run_id" in resumedEvents.at(-1).data, false);
  assert.equal(providerCalls.length, 1);
});

test("別園・別人・退園後はクライアント自己申告に関係なく取得を拒否する", async () => {
  const record = succeededFixture();
  const actor = { organizationId: "org-b", userId: "user-b", active: true };
  const app = transport.createAiRunRouter({
    repository: repository(record),
    authorizeRunAccess: async ({ run }) =>
      actor.active &&
      actor.organizationId === run.organizationId &&
      actor.userId === run.userId,
  });

  for (const path of [
    "/run-1?organizationId=org-a&userId=user-a",
    "/run-1/events?organizationId=org-a&userId=user-a",
  ]) {
    const response = await app.request(path);
    assert.equal(response.status, 403);
    assert.doesNotMatch(await response.text(), /synthetic final draft/u);
  }

  actor.organizationId = "org-a";
  actor.userId = "user-a";
  actor.active = false;
  assert.equal((await app.request("/run-1")).status, 403);
});

test("SSE送出中に所属が失効したら次イベントを送らず終了する", async () => {
  const record = succeededFixture();
  let active = true;
  const app = transport.createAiRunRouter({
    repository: repository(record),
    authorizeRunAccess: async () => active,
  });

  const response = await app.request("/run-1/events");
  const reader = response.body.getReader();
  const first = await reader.read();
  assert.equal(first.done, false);
  assert.match(new TextDecoder().decode(first.value), /^id: 1\n/u);

  active = false;
  const afterRevocation = await reader.read();
  assert.equal(afterRevocation.done, true);
});

test("cursor欠落は先頭、Last-Event-IDは続き、終端cursorは空streamになる", async () => {
  const record = succeededFixture();
  const app = transport.createAiRunRouter({
    repository: repository(record),
    authorizeRunAccess: async () => true,
  });

  const fromStart = parseSse(await (await app.request("/run-1/events")).text());
  assert.deepEqual(fromStart.map((event) => event.id), [1, 2, 3]);

  const fromHeader = parseSse(
    await (
      await app.request("/run-1/events", { headers: { "Last-Event-ID": "1" } })
    ).text(),
  );
  assert.deepEqual(fromHeader.map((event) => event.id), [2, 3]);

  const terminal = await app.request("/run-1/events?cursor=3");
  assert.equal(terminal.status, 200);
  assert.equal(await terminal.text(), "");
});

test("不正・競合・将来cursorをfail-closedで拒否する", async () => {
  const record = succeededFixture();
  const app = transport.createAiRunRouter({
    repository: repository(record),
    authorizeRunAccess: async () => true,
  });

  for (const suffix of [
    "cursor=-1",
    "cursor=1.0",
    "cursor=01",
    "cursor=unsafe",
    "cursor=1&cursor=2",
  ]) {
    const response = await app.request(`/run-1/events?${suffix}`);
    assert.equal(response.status, 400);
  }
  const conflict = await app.request("/run-1/events?cursor=1", {
    headers: { "Last-Event-ID": "2" },
  });
  assert.equal(conflict.status, 400);
  assertRunError(await conflict.json(), "INVALID_CURSOR");

  const future = await app.request("/run-1/events?cursor=99");
  assert.equal(future.status, 409);
  const futureBody = await future.json();
  assertRunError(futureBody, "CURSOR_OUT_OF_RANGE");
  assert.equal("maxCursor" in futureBody, false);
});

test("同一sequenceの完全重複は1回だけ送り、矛盾する重複は拒否する", async () => {
  const record = succeededFixture();
  const duplicate = record.events[1];
  const deduplicatingApp = transport.createAiRunRouter({
    repository: repository({ ...record, events: [...record.events, duplicate] }),
    authorizeRunAccess: async () => true,
  });
  const events = parseSse(await (await deduplicatingApp.request("/run-1/events")).text());
  assert.deepEqual(events.map((event) => event.id), [1, 2, 3]);

  const conflictingApp = transport.createAiRunRouter({
    repository: repository({
      ...record,
      events: [
        ...record.events,
        { runId: "run-1", sequence: 2, type: "failed", status: "failed" },
      ],
    }),
    authorizeRunAccess: async () => true,
  });
  assert.equal((await conflictingApp.request("/run-1/events")).status, 500);
});

test("client abortはRunを取消さず、backpressureで未読イベントを先送りしない", async () => {
  const record = succeededFixture();
  let repositoryReads = 0;
  const app = transport.createAiRunRouter({
    repository: {
      async getRun(runId, { afterSequence, eventLimit }) {
        repositoryReads += 1;
        return runId === record.run.id
          ? {
              ...record,
              events: record.events
                .filter((event) => event.sequence > afterSequence)
                .slice(0, eventLimit),
            }
          : null;
      },
    },
    authorizeRunAccess: async () => true,
  });
  const abortController = new AbortController();
  const response = await app.request(
    new Request("http://localhost/run-1/events", { signal: abortController.signal }),
  );
  assert.equal(repositoryReads, 1);

  const reader = response.body.getReader();
  const first = await reader.read();
  assert.equal(first.done, false);
  assert.equal(repositoryReads, 2);
  abortController.abort();
  assert.equal((await reader.read()).done, true);
  assert.equal(record.run.status, "succeeded");
});

test("本文はSSEへ載せず、確定結果responseのpayload上限を超えたら返さない", async () => {
  const { record } = await executedFixture();
  const app = transport.createAiRunRouter({
    repository: repository(record),
    authorizeRunAccess: async () => true,
  });
  const streamText = await (await app.request("/run-stream/events")).text();
  assert.doesNotMatch(streamText, /synthetic streamed draft|synthetic request/u);

  const oversizedApp = transport.createAiRunRouter({
    repository: repository({
      ...record,
      result: { ...record.result, content: `private-${"x".repeat(270 * 1024)}` },
    }),
    authorizeRunAccess: async () => true,
  });
  const oversized = await oversizedApp.request("/run-stream");
  assert.equal(oversized.status, 500);
  assertRunError(await oversized.json(), "RUN_PAYLOAD_TOO_LARGE");

  const oversizedReference = "r".repeat(70 * 1024);
  const oversizedReferenceApp = transport.createAiRunRouter({
    repository: repository({
      ...record,
      run: { ...record.run, resultReference: oversizedReference },
      result: { reference: oversizedReference, content: "bounded" },
    }),
    authorizeRunAccess: async () => true,
  });
  assert.equal((await oversizedReferenceApp.request("/run-stream")).status, 500);
});

test("truthy文字列・認可例外・repositoryの別Run返却をfail-closedで拒否する", async () => {
  const record = succeededFixture();
  for (const authorizeRunAccess of [
    async () => "true",
    async () => {
      throw new Error("private authorization detail");
    },
  ]) {
    const app = transport.createAiRunRouter({
      repository: repository(record),
      authorizeRunAccess,
    });
    const response = await app.request("/run-1");
    assert.equal(response.status, 403);
    assert.doesNotMatch(await response.text(), /private authorization detail/u);
  }

  const mismatched = transport.createAiRunRouter({
    repository: { async getRun() { return record; } },
    authorizeRunAccess: async () => true,
  });
  assert.equal((await mismatched.request("/different-run")).status, 500);

  const malformed = transport.createAiRunRouter({
    repository: { async getRun() { return { run: null }; } },
    authorizeRunAccess: async () => true,
  });
  assert.equal((await malformed.request("/run-1")).status, 500);
});

test("古すぎるcursorの一括再送を上限で拒否する", async () => {
  const record = succeededFixture();
  const manyEvents = Array.from({ length: 1_001 }, (_, index) => ({
    runId: record.run.id,
    sequence: index + 1,
    type: "status",
    status: "running",
  }));
  const app = transport.createAiRunRouter({
    repository: repository({
      ...record,
      events: manyEvents,
      latestSequence: 1_001,
    }),
    authorizeRunAccess: async () => true,
  });

  const response = await app.request("/run-1/events");
  assert.equal(response.status, 409);
  const body = await response.json();
  assertRunError(body, "CURSOR_TOO_OLD");
  assert.equal("latestCursor" in body, false);
});

test("repository例外は固定503へ閉じ、生例外をstderrやresponseへ漏らさない", async () => {
  const secret = "SECRET_DB_DETAIL";
  const messages = [];
  const originalConsoleError = console.error;
  console.error = (...values) => messages.push(values.join(" "));
  try {
    const app = transport.createAiRunRouter({
      repository: {
        async getRun() {
          throw new Error(secret);
        },
      },
      authorizeRunAccess: async () => true,
    });

    for (const path of ["/run-1", "/run-1/events"]) {
      const response = await app.request(path);
      assert.equal(response.status, 503);
      const body = await response.json();
      assertRunError(body, "RUN_REPOSITORY_UNAVAILABLE");
      assert.equal(JSON.stringify(body).includes(secret), false);
    }
  } finally {
    console.error = originalConsoleError;
  }
  assert.equal(messages.length, 0);
  assert.doesNotMatch(messages.join(" "), new RegExp(secret, "u"));
});

test("確定結果はallowlist projectionだけを返し、未知fieldを落とす", async () => {
  const record = succeededFixture();
  const app = transport.createAiRunRouter({
    repository: repository({
      ...record,
      result: {
        ...record.result,
        token: "private-token",
        providerRequestId: "private-provider-request",
      },
    }),
    authorizeRunAccess: async () => true,
  });

  const response = await app.request("/run-1");
  assert.deepEqual((await response.json()).result, {
    reference: "artifact-1",
    content: "synthetic final draft",
  });
});

test("欠落・非object・Arrayのresultを固定エラーへ閉じ、stderrへ漏らさない", async () => {
  const record = succeededFixture();
  const messages = [];
  const originalConsoleError = console.error;
  console.error = (...values) => messages.push(values.join(" "));
  try {
    for (const invalidResult of [undefined, "private-result", []]) {
      const app = transport.createAiRunRouter({
        repository: repository({ ...record, result: invalidResult }),
        authorizeRunAccess: async () => true,
      });
      const response = await app.request("/run-1");
      assert.equal(response.status, 500);
      assertRunError(await response.json(), "RUN_RECORD_INVALID");
    }
  } finally {
    console.error = originalConsoleError;
  }
  assert.equal(messages.length, 0);
});

test("確定本文はsucceededのsettledとreconciliation_pendingで返す", async () => {
  const record = succeededFixture();
  const pendingSettlement = transport.createAiRunRouter({
    repository: repository({
      ...record,
      run: { ...record.run, settlementStatus: "reconciliation_pending" },
    }),
    authorizeRunAccess: async () => true,
  });
  const pendingResponse = await pendingSettlement.request("/run-1");
  assert.equal(pendingResponse.status, 200);
  assert.deepEqual((await pendingResponse.json()).result, {
    reference: "artifact-1",
    content: "synthetic final draft",
  });

  const running = transport.createAiRunRouter({
    repository: repository({
      ...record,
      run: {
        ...record.run,
        status: "running",
        settlementStatus: "reconciliation_pending",
        outcome: null,
      },
    }),
    authorizeRunAccess: async () => true,
  });
  const runningResponse = await running.request("/run-1");
  assert.equal(runningResponse.status, 200);
  assert.equal((await runningResponse.json()).result, null);
});

test("repository読取はcursorと最大1001件のbounded契約を渡す", async () => {
  const record = succeededFixture();
  const reads = [];
  const baseRepository = repository(record);
  const app = transport.createAiRunRouter({
    repository: {
      async getRun(runId, options) {
        reads.push(options);
        return baseRepository.getRun(runId, options);
      },
    },
    authorizeRunAccess: async () => true,
  });

  const response = await app.request("/run-1/events?cursor=1");
  await response.text();
  assert.deepEqual(reads[0], { afterSequence: 1, eventLimit: 1_001 });
  assert.equal(reads.slice(1).every((read) => read.eventLimit === 0), true);

  await app.request("/run-1");
  assert.deepEqual(reads.at(-1), { afterSequence: 0, eventLimit: 0 });
});

test("保持期限切れの明示証跡だけnullable結果を返し、実欠損や偽flagを成功扱いにしない", async () => {
  const record = succeededFixture();
  const expired = { ...record, result: null, resultExpired: true };
  const app = transport.createAiRunRouter({ repository: repository(expired), authorizeRunAccess: async () => true });
  const response = await app.request("http://minori.test/run-1");
  assert.equal(response.status, 200);
  const expiredBody = await response.json();
  assert.deepEqual(expiredBody, publicRunBody(record.run, null));
  assert.equal("parent_run_id" in expiredBody, false);
  assert.equal("cancel_requested" in expiredBody, false);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const pendingExpired = transport.createAiRunRouter({
    repository: repository({
      ...expired,
      run: { ...record.run, settlementStatus: "reconciliation_pending" },
    }),
    authorizeRunAccess: async () => true,
  });
  assert.equal((await pendingExpired.request("http://minori.test/run-1")).status, 200);
  assert.equal((await pendingExpired.request("http://minori.test/run-1").then((pending) => pending.json())).result, null);
  for (const corrupt of [
    { ...record, result: null },
    { ...record, result: null, resultExpired: "true" },
    { ...record, result: null, resultExpired: false },
    { ...record, resultExpired: true },
    { ...expired, run: { ...record.run, resultReference: null } },
  ]) {
    const invalid = transport.createAiRunRouter({ repository: repository(corrupt), authorizeRunAccess: async () => true });
    assert.equal((await invalid.request("http://minori.test/run-1?resultExpired=true")).status, 500);
  }
  const denied = transport.createAiRunRouter({ repository: repository(expired), authorizeRunAccess: async () => false });
  assert.equal((await denied.request("http://minori.test/run-1")).status, 403);
});

test("sequence欠落は静かに送らずrepository不整合として拒否する", async () => {
  const record = succeededFixture();
  const app = transport.createAiRunRouter({
    repository: repository({
      ...record,
      events: [record.events[0], record.events[2]],
    }),
    authorizeRunAccess: async () => true,
  });

  const response = await app.request("/run-1/events");
  assert.equal(response.status, 500);
  assertRunError(await response.json(), "RUN_EVENTS_INVALID");
});
