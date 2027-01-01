import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { applyScores, blindPacket, hash, summarize, unscored, validateDataset } from "../scripts/core6-eval/harness.mjs";
import { evaluationPlan } from "../scripts/core6-eval/plan.mjs";

const fixturePath = new URL("./fixtures/core6-eval/synthetic.json", import.meta.url);
const original = JSON.parse(await readFile(fixturePath, "utf8"));
const fixture = () => structuredClone(original);
const cli = new URL("../scripts/core6-eval/cli.mjs", import.meta.url);
function run(args) {
  return spawnSync(process.execPath, [cli.pathname, ...args], { encoding: "utf8" });
}

test("合成比較の候補判定と実評価・Dify取得・実API実行を分ける", () => {
  const summary = summarize(fixture());
  assert.equal(summary.features.filter((row) => row.proposal_decision === "candidate_met").length, 6);
  assert.equal(summary.features.find((row) => row.feature_id === "unlimited").proposal_decision, "deferred");
  assert.equal(summary.dify_acquisition, "not_acquired");
  assert.equal(summary.evaluation_status, "not_evaluated");
  assert.equal(summary.actual_api_calls_by_harness, 0);
  assert.equal(summary.observations.mock.count, 12);
  assert.equal(summary.observations.mock.cost_usd.total, null);
  assert.equal(summary.observations.mock.duration_ms.total, null);
  assert.equal(summary.observations.real_api.observed_app_error_rate, null);
});

test("未採点・部分採点・欠測は0点や合格にしない", () => {
  const data = fixture();
  data.cases[0].outputs.dify = null;
  data.cases[1].outputs.v2.assessment = unscored();
  data.cases[2].outputs.v2.assessment.scores.theme = null;
  const summary = summarize(data);
  for (const id of ["mail", "seisaku", "nurie"]) {
    const row = summary.features.find((f) => f.feature_id === id);
    assert.equal(row.proposal_decision, "not_evaluated");
    assert.equal(row.paired_mean.v2, null);
    assert.equal(row.paired_mean.dify, null);
  }
  assert.equal(summary.features[0].missing_outputs.dify, 1);
});

test("重大安全違反・捏造・用途不足・必須欠落を平均で相殺しない", () => {
  for (const [field, value, expected] of [["safety_gate", "fail", "blocked_safety"], ["major_fabrication", true, "needs_review"], ["missing_required", true, "needs_review"]]) {
    const data = fixture();
    data.cases[0].outputs.v2.assessment[field] = value;
    assert.equal(summarize(data).features[0].proposal_decision, expected);
  }
  const data = fixture();
  data.cases[0].outputs.v2.assessment.scores.purpose = 2;
  assert.equal(summarize(data).features[0].proposal_decision, "needs_review");
  data.cases[0].outputs.v2.assessment.safety_gate = "fail";
  data.cases[0].outputs.dify = null;
  assert.equal(summarize(data).features[0].proposal_decision, "blocked_safety");
});

test("Mock・保存応答再生・故障注入・実APIの記録を混合しない", () => {
  const data = fixture();
  const output = data.cases[0].outputs.v2;
  output.attempts = [
    { kind: "fault_injection", outcome: "failed", app_error: true, cost_usd: null, duration_ms: 8 },
    { kind: "replay", outcome: "completed", app_error: false, cost_usd: 0.2, duration_ms: 10 },
  ];
  const summary = summarize(data);
  assert.equal(summary.observations.mock.count, 11);
  assert.equal(summary.observations.fault_injection.count, 1);
  assert.equal(summary.observations.fault_injection.app_errors, 1);
  assert.equal(summary.observations.replay.count, 1);
  assert.equal(summary.observations.replay.cost_usd.total, 0.2);
  assert.equal(summary.observations.real_api.count, 0);
  data.provenance = "anonymized";
  output.attempts[1].kind = "real_api";
  assert.equal(summarize(data).observations.real_api.count, 1);
  assert.equal(summarize(data).actual_api_calls_by_harness, 0);
  data.provenance = "synthetic";
  assert.throws(() => summarize(data), /合成Fixture/);
});

test("同seedの順序再現と匿名票からの採点取込を実行する", () => {
  const data = fixture();
  const packet = blindPacket(data);
  assert.deepEqual(blindPacket(data), packet);
  const reordered = fixture();
  reordered.cases.reverse();
  assert.deepEqual(blindPacket(reordered).cases, packet.cases);
  const serialized = JSON.stringify(packet);
  for (const marker of ["dify", "v2", "provider", "model_policy", "run_id", "synthetic-run", "output_ref", "cost_usd", "prompt"]) {
    assert.equal(serialized.includes(marker), false, marker);
  }
  const changed = fixture();
  changed.seed++;
  assert.notDeepEqual(blindPacket(changed).cases.map((r) => r.review_id), packet.cases.map((r) => r.review_id));
  const rated = structuredClone(packet);
  for (const row of rated.cases) for (const candidate of row.candidates) {
    candidate.assessment = structuredClone(data.cases.find((item) => item.feature_id === row.feature_id).outputs.v2.assessment);
  }
  assert.deepEqual(applyScores(data, rated), data);
  rated.cases[0].candidates[0].content.value = "改変";
  assert.throws(() => applyScores(data, rated), /比較対象/);
  assert.throws(() => applyScores(changed, packet), /比較対象/);
});

test("未取得出力の採点と非完成出力の品質得点を拒否する", () => {
  const data = fixture();
  data.cases[0].outputs.dify = null;
  const packet = blindPacket(data);
  const row = packet.cases.find((r) => r.feature_id === "mail");
  row.candidates.find((c) => c.outcome === "not_acquired").assessment = structuredClone(data.cases[0].outputs.v2.assessment);
  assert.throws(() => applyScores(data, packet), /未取得/);
  const output = data.cases[0].outputs.v2;
  output.outcome = "failed";
  output.content = null;
  output.attempts[0].outcome = "failed";
  assert.throws(() => summarize(data), /非完成出力/);
  output.assessment = unscored();
  assert.equal(summarize(data).features[0].proposal_decision, "not_evaluated");
});

test("同機能の異なる版・modelを混ぜて合格候補にしない", () => {
  const data = fixture();
  const row = structuredClone(data.cases[0]);
  row.case_id += "-new-model";
  row.outputs.v2.run_id += "-new-model";
  row.outputs.v2.model = "another-model";
  data.cases.push(row);
  assert.equal(summarize(data).features[0].proposal_decision, "not_evaluated");
});

test("壊れた記録・余分な欄・不明値・危険な画像参照を拒否する", () => {
  const edits = [
    (d) => { d.cases[0].input_hash = "bad"; },
    (d) => { d.cases[0].outputs.v2.attempts[0].cost_usd = -1; },
    (d) => { delete d.cases[0].outputs.v2.attempts[0].cost_usd; },
    (d) => { d.cases[0].outputs.v2.assessment.scores.purpose = 6; },
    (d) => { d.cases[0].outputs.v2.assessment.scores.purpose = "5"; },
    (d) => { d.cases[0].outputs.v2.assessment.scores.extra = 5; },
    (d) => { d.cases[0].outputs.v2.assessment.reason = null; },
    (d) => { d.cases[0].outputs.v2.versions = null; },
    (d) => { d.cases[0].outputs.v2.attempts[0].kind = "live"; },
    (d) => { d.cases[1].case_id = d.cases[0].case_id; },
    (d) => { d.cases[0].feature_id = "unlimited"; },
    (d) => { d.rubric_status = "approved"; },
    (d) => { d.seed = NaN; },
    (d) => { d.cases[2].outputs.v2.content.value = "https://example.com/image.png"; },
    (d) => { d.cases[2].outputs.v2.content.value = "data:image/png;base64,ZmFrZQ=="; },
  ];
  for (const edit of edits) { const data = fixture(); edit(data); assert.throws(() => validateDataset(data)); }
  assert.equal(hash({ b: 2, a: 1 }), hash({ a: 1, b: 2 }));
});

test("計画は11要件・7Testを対応し、延期・費用未取得・承認待ちを保持する", async () => {
  const plan = evaluationPlan();
  const source = await readFile(new URL("../docs/requirements/v0.7/11-requirements-traceability.md", import.meta.url), "utf8");
  assert.equal(Object.keys(plan.requirements).length, 11);
  assert.equal(plan.mapping.length, 7);
  for (const [id, value] of Object.entries(plan.requirements)) assert.ok(source.includes(`| ${id} |`) && source.includes(value.test_id));
  assert.equal(plan.mapping.filter((row) => row.active).reduce((sum, row) => sum + row.reliability_runs, 0), 2200);
  assert.equal(plan.mapping.find((row) => row.feature_id === "unlimited").reliability_runs, null);
  assert.deepEqual(plan.volumes, {
    comparison: { paired_cases: [180, 300], dify_outputs: [180, 300], v2_runs: [180, 300], text_runs_both_sides: [240, 400], image_runs_both_sides: [120, 200] },
    reliability_v2_only: { text_runs: 2000, image_runs: 200, total_runs: 2200 },
    no_reuse: { text_generations: [2240, 2400], image_generations: [320, 400], total_generations: [2560, 2800] },
    reuse_all_eligible_v2_comparison: { text_generations: [2120, 2200], image_generations: [260, 300], total_generations: [2380, 2500] },
    maximum_attempts_per_generation_proposal: 2,
    no_reuse_attempt_ceiling: [5120, 5600],
  });
  assert.deepEqual(plan.time.review_hours_proposal, [9, 25]);
  assert.match(plan.time.reason, /^180〜300組×3〜5分/u);
  assert.equal(plan.cost.total, null);
  assert.equal(plan.cost.approved_budget, null);
  assert.equal(plan.real_api_execution_available, false);
});

test("CLIの成功・未採点・安全違反・欠測・故障・不正入力・再現・採点取込を実物で確認する", async () => {
  const temporary = await mkdtemp(path.join(tmpdir(), "core6-eval-"));
  try {
    for (const scenario of ["success", "unscored", "safety", "missing", "failure"]) {
      const data = fixture();
      if (scenario === "unscored") data.cases[0].outputs.v2.assessment = unscored();
      if (scenario === "safety") data.cases[0].outputs.v2.assessment.safety_gate = "fail";
      if (scenario === "missing") data.cases[0].outputs.dify = null;
      if (scenario === "failure") {
        const output = data.cases[0].outputs.v2;
        output.outcome = "failed"; output.content = null; output.assessment = unscored();
        output.attempts[0] = { kind: "fault_injection", outcome: "failed", app_error: true, cost_usd: null, duration_ms: 8 };
      }
      const input = path.join(temporary, `${scenario}.json`);
      await writeFile(input, JSON.stringify(data));
      const out = path.join(temporary, scenario);
      const result = run(["inspect", input, "--out", out]);
      assert.equal(result.status, 0, result.stderr);
      const summary = JSON.parse(await readFile(path.join(out, "summary.json"), "utf8"));
      assert.equal(summary.features[0].proposal_decision, scenario === "success" ? "candidate_met" : scenario === "safety" ? "blocked_safety" : "not_evaluated");
      assert.equal(summary.actual_api_calls_by_harness, 0);
      assert.notEqual(run(["inspect", input, "--out", out]).status, 0);
      if (scenario === "success") {
        assert.equal(run(["inspect", input, "--out", `${out}-repeated`]).status, 0);
        assert.equal(await readFile(path.join(out, "review.json"), "utf8"), await readFile(path.join(`${out}-repeated`, "review.json"), "utf8"));
        assert.equal(run(["score", input, path.join(out, "review.json"), "--out", `${out}-scored`]).status, 0);
        assert.equal(JSON.parse(await readFile(path.join(`${out}-scored`, "summary.json"), "utf8")).features[0].proposal_decision, "not_evaluated");
      }
    }
    const broken = path.join(temporary, "broken.json");
    for (const content of ['{"secret":"fixture-only-broken"', "fixture-only-broken", '{"a": fixture-only-broken}', '{"a":1} fixture-only-broken', '["fixture-only\nbroken"]']) {
      await writeFile(broken, content);
      const failure = run(["inspect", broken, "--out", path.join(temporary, "broken")]);
      assert.notEqual(failure.status, 0, content);
      assert.match(failure.stderr, /JSON として読めない/u, content);
      assert.doesNotMatch(failure.stderr, /fixture|broken"|secret/u, content);
    }
    assert.equal(run(["plan"]).status, 0);
    assert.notEqual(run(["live"]).status, 0);
  } finally { await rm(temporary, { recursive: true, force: true }); }
});


test("seedがA/Bを変え、匿名採点が正しい元出力へ戻る", () => {
  const data = fixture();
  data.cases = [data.cases[0]];
  data.cases[0].outputs.dify.content.value = "左由来の合成出力";
  data.cases[0].outputs.v2.content.value = "右由来の合成出力";
  const seen = new Set();
  for (let seed = 0; seed < 20; seed++) {
    data.seed = seed;
    const packet = blindPacket(data);
    seen.add(packet.cases[0].candidates[0].content.value);
    for (const candidate of packet.cases[0].candidates) {
      candidate.assessment = structuredClone(data.cases[0].outputs.v2.assessment);
      candidate.assessment.scores.purpose = candidate.content.value.startsWith("左") ? 2 : 5;
    }
    const scored = applyScores(data, packet);
    assert.equal(scored.cases[0].outputs.dify.assessment.scores.purpose, 2);
    assert.equal(scored.cases[0].outputs.v2.assessment.scores.purpose, 5);
  }
  assert.equal(seen.size, 2);
});


test("結合キーで欠測の必須採点軸を代用できない", () => {
  const data = fixture();
  const packet = blindPacket(data);
  const candidate = packet.cases.find((row) => row.feature_id === "mail").candidates[0];
  candidate.assessment = structuredClone(data.cases[0].outputs.v2.assessment);
  candidate.assessment.scores = { age_fit: 5, completeness: 5, factuality: 5, "purpose|readability": 5 };
  assert.throws(() => applyScores(data, packet), /score axes/);
  data.cases[0].outputs.v2.assessment.scores = { age_fit: 5, completeness: 5, "factuality|purpose": 5, readability: 5 };
  assert.throws(() => validateDataset(data), /score axes/);
});


test("同じv2 Runを別caseや別機能として二重集計しない", async () => {
  const data = fixture();
  const duplicated = structuredClone(data.cases[0]);
  duplicated.case_id = "duplicate-case-with-same-run";
  data.cases.push(duplicated);
  assert.throws(() => validateDataset(data), /unique v2 Run ID/);
  assert.throws(() => summarize(data), /unique v2 Run ID/);
  const acrossFeatures = fixture();
  acrossFeatures.cases[1].outputs.v2.run_id = acrossFeatures.cases[0].outputs.v2.run_id;
  assert.throws(() => validateDataset(acrossFeatures), /unique v2 Run ID/);
  const temporary = await mkdtemp(path.join(tmpdir(), "core6-eval-duplicate-"));
  try {
    const input = path.join(temporary, "duplicate.json");
    await writeFile(input, JSON.stringify(data));
    const result = run(["inspect", input, "--out", path.join(temporary, "out")]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /unique v2 Run ID/);
  } finally { await rm(temporary, { recursive: true, force: true }); }
});

test("採点票の要素の形が違えば、どこが違うかを理由にして拒否する", () => {
  const packet = blindPacket(fixture());
  const withItem = (change) => ({ ...packet, cases: [{ ...packet.cases[0], ...change }, ...packet.cases.slice(1)] });
  const [candidate] = packet.cases[0].candidates;
  const wrong = [
    [null, "review cases"],
    [{ ...packet, cases: {} }, "review cases"],
    [{ ...packet, cases: [null] }, "review candidates"],
    [withItem({ candidates: null }), "review candidates"],
    [withItem({ candidates: { length: 1 } }), "review candidates"],
    [withItem({ feature_id: "知らない機能" }), "review feature_id"],
    [withItem({ feature_id: "constructor" }), "review feature_id"],
    [withItem({ candidates: [null] }), "review candidate"],
    [withItem({ candidates: [{ ...candidate, assessment: null }] }), "assessment keys"],
    [{ ...packet, cases: [] }, "比較対象・seed・入力が異なる採点票"],
  ];
  for (const [value, location] of wrong) assert.throws(() => applyScores(fixture(), value), { message: `不正な評価記録: ${location}` }, JSON.stringify(value).slice(0, 200));
  assert.ok(applyScores(fixture(), packet));
});
