import assert from "node:assert/strict";
import test from "node:test";

import {
  MAIL_LANGUAGES,
  MAIL_REPLY_FIXTURES,
  MAIL_REPLY_RULES,
  MAIL_TONES,
  featureAccess,
  mailInputToWire,
  renderMailPrompt,
} from "../packages/contracts/dist/index.js";

const ai = await import("../apps/api/dist/domain/ai/index.js");

const SCHEDULE = /明日|来週|来月|今週|今日|明後日|tomorrow|next week|\d{1,4}年|\d{1,2}月\d{1,2}日|\d{1,2}:\d{2}|\d{4}-\d{2}-\d{2}/giu;

function scheduleTokens(value) {
  return new Set(value.match(SCHEDULE) ?? []);
}

function spy(provider) {
  const calls = [];
  return {
    calls,
    provider: {
      id: provider.id,
      modelId: provider.modelId,
      capabilities: provider.capabilities,
      execute(request) {
        calls.push(request);
        return provider.execute(request);
      },
    },
  };
}

async function withoutNetwork(run) {
  const calls = [];
  const previous = globalThis.fetch;
  globalThis.fetch = async (...args) => {
    calls.push(args);
    throw new Error("network must stay unused");
  };
  try {
    return { result: await run(), calls };
  } finally {
    globalThis.fetch = previous;
  }
}

test("評価は全Fixtureをモックだけで通し、runnableはfalseのままにする", async () => {
  assert.deepEqual(featureAccess("mail"), { registered: true, runnable: false, allowed: false });
  assert.deepEqual(new Set(MAIL_REPLY_FIXTURES.map((fixture) => fixture.input.language).filter((language) => language !== null)), new Set(MAIL_LANGUAGES));
  assert.deepEqual(new Set(MAIL_REPLY_FIXTURES.map((fixture) => fixture.input.tone).filter((tone) => tone !== null)), new Set(MAIL_TONES));

  for (const fixture of MAIL_REPLY_FIXTURES) {
    const prompt = renderMailPrompt(fixture.input);
    for (const rule of MAIL_REPLY_RULES) assert.equal(prompt.includes(rule), true, fixture.id);
    assert.equal(prompt.includes("BEGIN original_email"), true, fixture.id);
    assert.equal(prompt.includes(fixture.input.originalEmail), true, fixture.id);
    assert.equal(prompt.includes("BEGIN reply_points"), true, fixture.id);
    assert.equal(prompt.includes(fixture.input.replyPoints), true, fixture.id);
    const language = fixture.input.language === null ? "日本語（指定なし）" : fixture.input.language;
    const tone = fixture.input.tone === null ? "ビジネス（敬語）（指定なし）" : fixture.input.tone;
    assert.equal(prompt.includes(`言語: ${language}`), true, fixture.id);
    assert.equal(prompt.includes(`トーン: ${tone}`), true, fixture.id);

    const allowed = scheduleTokens(`${fixture.input.originalEmail}\n${fixture.input.replyPoints}`);
    for (const token of scheduleTokens(`${fixture.draft.subject}\n${fixture.draft.body}`)) {
      assert.equal(allowed.has(token), true, `${fixture.id}:${token}`);
    }

    const mock = ai.createCiMockAdapter({
      results: [{
        kind: "succeeded",
        output: JSON.stringify(fixture.draft),
        delivery: "complete",
      }],
    });
    const watched = spy(mock);
    const { result, calls } = await withoutNetwork(() => ai.TEXT_FEATURES.mail.execute({
      runId: `eval-${fixture.id}`,
      body: mailInputToWire(fixture.input),
      provider: watched.provider,
    }));
    assert.equal(calls.length, 0, fixture.id);
    assert.equal(watched.calls.length, 1, fixture.id);
    assert.equal(watched.calls[0].input, prompt, fixture.id);
    assert.equal(watched.calls[0].maxOutputTokens, ai.TEXT_FEATURES.mail.maxOutputTokens, fixture.id);
    assert.deepEqual(result, { kind: "completed", draft: fixture.draft });
  }

  assert.deepEqual(featureAccess("mail"), { registered: true, runnable: false, allowed: false });
});
