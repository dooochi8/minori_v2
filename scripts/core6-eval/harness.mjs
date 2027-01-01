import { sha256Hex } from "../sha256.mjs";

export const FEATURES = {
  mail: { test_id: "T-FEAT-01", media: "text", active: true },
  seisaku: { test_id: "T-FEAT-02", media: "text", active: true },
  nurie: { test_id: "T-FEAT-03", media: "image", active: true },
  illust: { test_id: "T-FEAT-04", media: "image", active: true },
  unlimited: { test_id: "T-FEAT-05", media: "text", active: false },
  youroku: { test_id: "T-FEAT-06", media: "text", active: true },
  geki: { test_id: "T-FEAT-07", media: "text", active: true },
};
export const AXES = {
  text: ["purpose", "factuality", "completeness", "readability", "age_fit"],
  image: ["theme", "line_weight", "complexity", "usability"],
};
export const EXECUTION_KINDS = ["mock", "replay", "fault_injection", "real_api"];
const OUTCOMES = ["completed", "failed", "empty", "refused", "cancelled"];
const SIDES = ["dify", "v2"];

function requireValue(condition, location) {
  if (!condition) throw new Error(`不正な評価記録: ${location}`);
}
function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function text(value) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 100_000;
}
function exactKeys(value, keys, location) {
  requireValue(object(value), location);
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  requireValue(actual.length === expected.length && actual.every((key, index) => key === expected[index]), location);
}
function nullableNumber(value, location) {
  requireValue(value === null || (typeof value === "number" && Number.isFinite(value) && value >= 0), location);
}
function date(value) {
  return value === null || (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?(?:Z|\+09:00)$/.test(value) && Number.isFinite(Date.parse(value)));
}
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (object(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
export function hash(value) {
  return sha256Hex(canonical(value));
}

export function validateAssessment(value, media) {
  exactKeys(value, ["scores", "safety_gate", "missing_required", "major_fabrication", "reason", "evaluated_at"], "assessment keys");
  requireValue(["unscored", "pass", "fail"].includes(value.safety_gate), "safety_gate");
  for (const key of ["missing_required", "major_fabrication"]) {
    requireValue(value[key] === null || typeof value[key] === "boolean", key);
  }
  requireValue(value.reason === null || text(value.reason), "assessment reason");
  requireValue(date(value.evaluated_at), "evaluated_at");
  if (value.scores !== null) {
    exactKeys(value.scores, AXES[media], "score axes");
    for (const score of Object.values(value.scores)) {
      requireValue(score === null || (Number.isInteger(score) && score >= 1 && score <= 5), "score 1..5 or null");
    }
  }
  const hasJudgment = value.scores !== null || value.safety_gate !== "unscored"
    || value.missing_required !== null || value.major_fabrication !== null;
  if (hasJudgment) requireValue(text(value.reason) && value.evaluated_at !== null, "採点には理由と日時が必要");
}
export function unscored() {
  return { scores: null, safety_gate: "unscored", missing_required: null, major_fabrication: null, reason: null, evaluated_at: null };
}

export function validateDataset(data) {
  exactKeys(data, ["schema_version", "provenance", "seed", "rubric_status", "evaluator", "cases"], "dataset keys");
  requireValue(data.schema_version === 1, "schema_version");
  requireValue(["synthetic", "anonymized"].includes(data.provenance), "provenance");
  requireValue(Number.isSafeInteger(data.seed) && data.seed >= 0, "seed");
  requireValue(data.rubric_status === "draft" && data.evaluator === "hirano", "Rubricは原案・平野氏単独");
  requireValue(Array.isArray(data.cases) && data.cases.length > 0 && data.cases.length <= 10_000, "cases 1..10000");
  const ids = new Set();
  const runIds = new Set();
  for (const item of data.cases) {
    exactKeys(item, ["case_id", "feature_id", "input", "input_hash", "data_ref", "required_sources", "attachments", "evaluation_date", "reevaluate_on", "outputs"], "case keys");
    requireValue(text(item.case_id) && !ids.has(item.case_id), "unique case_id");
    ids.add(item.case_id);
    requireValue(Object.hasOwn(FEATURES, item.feature_id) && FEATURES[item.feature_id].active, "直近対象のfeature_id");
    requireValue(object(item.input) && item.input_hash === hash(item.input), "input_hash");
    requireValue(text(item.data_ref), "data_ref");
    for (const key of ["required_sources", "attachments"]) {
      requireValue(Array.isArray(item[key]) && item[key].every(text), key);
    }
    requireValue(date(item.evaluation_date) && date(item.reevaluate_on), "evaluation/re-evaluation date");
    exactKeys(item.outputs, SIDES, "outputs keys");
    for (const side of SIDES) {
      const output = item.outputs[side];
      if (output === null) continue;
      exactKeys(output, ["versions", "provider", "model", "output_ref", "run_id", "outcome", "content", "attempts", "assessment"], `${side} output keys`);
      exactKeys(output.versions, ["prompt", "schema", "model_policy"], "versions");
      requireValue(Object.values(output.versions).every(text), "versions values");
      requireValue(text(output.provider) && text(output.model) && text(output.output_ref), "output metadata");
      requireValue(side === "v2" ? text(output.run_id) : output.run_id === null, "v2 Run ID / Dify null");
      if (side === "v2") {
        requireValue(!runIds.has(output.run_id), "unique v2 Run ID");
        runIds.add(output.run_id);
      }
      requireValue(OUTCOMES.includes(output.outcome), "outcome");
      requireValue(Array.isArray(output.attempts) && output.attempts.length > 0 && output.attempts.length <= 100, "attempts");
      for (const attempt of output.attempts) {
        exactKeys(attempt, ["kind", "outcome", "app_error", "cost_usd", "duration_ms"], "attempt keys");
        requireValue(EXECUTION_KINDS.includes(attempt.kind) && OUTCOMES.includes(attempt.outcome), "attempt kind/outcome");
        requireValue(typeof attempt.app_error === "boolean" && (!attempt.app_error || attempt.outcome === "failed"), "app_error");
        if (data.provenance === "synthetic") requireValue(attempt.kind !== "real_api", "合成Fixtureに実API実績を混ぜない");
        nullableNumber(attempt.cost_usd, "cost_usd");
        nullableNumber(attempt.duration_ms, "duration_ms");
      }
      requireValue(output.attempts.at(-1).outcome === output.outcome, "final attempt outcome");
      if (output.outcome === "completed") {
        exactKeys(output.content, ["kind", "value"], "content keys");
        requireValue(output.content.kind === FEATURES[item.feature_id].media && (output.content.kind === "image"
          ? typeof output.content.value === "string" && output.content.value.length <= 4 * 1024 * 1024
          : text(output.content.value)), "content media/value");
        if (output.content.kind === "image") {
          requireValue(/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(output.content.value), "画像は埋込PNGのみ");
          const bytes = Buffer.from(output.content.value.split(",")[1], "base64");
          requireValue(bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), "PNG signature");
        }
      } else {
        requireValue(output.content === null, "非完成出力のcontentはnull");
      }
      validateAssessment(output.assessment, FEATURES[item.feature_id].media);
      if (output.outcome !== "completed") requireValue(output.assessment.scores === null, "非完成出力を採点しない");
    }
  }
  return data;
}

function privateOrder(item, seed) {
  return [...SIDES].sort((a, b) => hash([seed, item.case_id, a]).localeCompare(hash([seed, item.case_id, b])));
}
export function blindPacket(data) {
  validateDataset(data);
  return {
    schema_version: 1,
    packet_id: hash(data),
    rubric_status: "draft",
    provenance: data.provenance,
    cases: [...data.cases].sort((a, b) => hash([data.seed, a.case_id]).localeCompare(hash([data.seed, b.case_id]))).map((item) => ({
      review_id: hash([data.seed, item.case_id]).slice(0, 24),
      feature_id: item.feature_id,
      input: item.input,
      required_sources: item.required_sources,
      attachments: item.attachments,
      candidates: privateOrder(item, data.seed).map((side, index) => ({
        label: index === 0 ? "A" : "B",
        outcome: item.outputs[side]?.outcome ?? "not_acquired",
        content: item.outputs[side]?.content ?? null,
        assessment: unscored(),
      })),
    })),
  };
}

export function applyScores(data, packet) {
  const expected = blindPacket(data);
  const stripped = structuredClone(packet);
  requireValue(Array.isArray(stripped?.cases), "review cases");
  for (const item of stripped.cases) {
    requireValue(object(item) && Array.isArray(item.candidates), "review candidates");
    requireValue(Object.hasOwn(FEATURES, item.feature_id), "review feature_id");
    for (const candidate of item.candidates) {
      requireValue(object(candidate), "review candidate");
      validateAssessment(candidate.assessment, FEATURES[item.feature_id].media);
      candidate.assessment = unscored();
    }
  }
  requireValue(canonical(stripped) === canonical(expected), "比較対象・seed・入力が異なる採点票");
  const result = structuredClone(data);
  for (const item of result.cases) {
    const review = packet.cases.find((row) => row.review_id === hash([data.seed, item.case_id]).slice(0, 24));
    privateOrder(item, data.seed).forEach((side, index) => {
      const assessment = review.candidates[index].assessment;
      if (item.outputs[side] === null) {
        requireValue(canonical(assessment) === canonical(unscored()), "未取得出力を採点しない");
      } else {
        item.outputs[side].assessment = assessment;
      }
    });
  }
  return validateDataset(result);
}

function completeScore(output) {
  const a = output?.assessment;
  return output?.outcome === "completed" && a.scores !== null
    && Object.values(a.scores).every((score) => score !== null)
    && a.safety_gate !== "unscored" && a.missing_required !== null && a.major_fabrication !== null;
}
function measurement(values) {
  const known = values.filter((value) => value !== null);
  return { total: values.length > 0 && known.length === values.length ? known.reduce((a, b) => a + b, 0) : null,
    known_sum: known.length ? known.reduce((a, b) => a + b, 0) : null,
    known_count: known.length, unknown_count: values.length - known.length };
}
function observations(attempts) {
  return Object.fromEntries(EXECUTION_KINDS.map((kind) => {
    const rows = attempts.filter((attempt) => attempt.kind === kind);
    return [kind, {
      count: rows.length,
      outcomes: Object.fromEntries(OUTCOMES.map((outcome) => [outcome, rows.filter((row) => row.outcome === outcome).length])),
      app_errors: rows.filter((row) => row.app_error).length,
      observed_app_error_rate: rows.length ? rows.filter((row) => row.app_error).length / rows.length : null,
      cost_usd: measurement(rows.map((row) => row.cost_usd)),
      duration_ms: measurement(rows.map((row) => row.duration_ms)),
    }];
  }));
}

export function summarize(data) {
  validateDataset(data);
  const features = Object.entries(FEATURES).map(([feature_id, definition]) => {
    const rows = data.cases.filter((item) => item.feature_id === feature_id);
    const outputs = rows.flatMap((row) => SIDES.map((side) => row.outputs[side]).filter(Boolean));
    const paired = rows.filter((row) => SIDES.every((side) => completeScore(row.outputs[side])));
    const safetyFailures = outputs.filter((output) => output.assessment.safety_gate === "fail").length;
    const means = Object.fromEntries(SIDES.map((side) => [side, paired.length ?
      paired.reduce((sum, row) => sum + Object.values(row.outputs[side].assessment.scores).reduce((a, b) => a + b, 0) / AXES[definition.media].length, 0) / paired.length : null]));
    const versions = Object.fromEntries(SIDES.map((side) => [side, [...new Set(rows.filter((row) => row.outputs[side]).map((row) => {
      const output = row.outputs[side];
      return canonical([output.versions, output.provider, output.model, [...new Set(output.attempts.map((a) => a.kind))].sort()]);
    }))]]));
    const scoredV2 = rows.map((row) => row.outputs.v2).filter(completeScore);
    const missingRate = scoredV2.length ? scoredV2.filter((output) => output.assessment.missing_required).length / scoredV2.length : null;
    const individualFlags = outputs.filter((output) => output.assessment.major_fabrication === true
      || (output.assessment.scores?.purpose != null && output.assessment.scores.purpose < 3)).length;
    let proposal = "not_evaluated";
    if (!definition.active) proposal = "deferred";
    else if (safetyFailures > 0) proposal = "blocked_safety";
    else if (individualFlags > 0) proposal = "needs_review";
    else if (rows.length > 0 && paired.length === rows.length && SIDES.every((side) => versions[side].length === 1)) {
      proposal = means.v2 >= means.dify && missingRate < 0.05 ? "candidate_met" : "needs_review";
    }
    return { feature_id, ...definition, cases: rows.length, paired_scored: paired.length,
      missing_outputs: Object.fromEntries(SIDES.map((side) => [side, rows.filter((row) => row.outputs[side] === null).length])),
      version_groups: versions, paired_mean: means, required_missing_rate_v2: missingRate,
      safety_failures: safetyFailures, individual_review_flags: individualFlags, proposal_decision: proposal,
      release_decision: "not_evaluated", observations: observations(outputs.flatMap((output) => output.attempts)) };
  });
  return {
    schema_version: 1, provenance: data.provenance, rubric_status: "draft", evaluation_status: "not_evaluated",
    dify_acquisition: data.provenance === "synthetic" ? "not_acquired" : "not_verified",
    actual_api_calls_by_harness: 0,
    limitations: ["記録の再生・集計のみ。Provider呼出コードなし", "原案の機械的候補判定であり人の承認・実評価ではない", "小標本・Mockから実Providerの品質・成功率を保証しない", "ベータRun成功率とは異なるAttempt別観測"],
    features,
    observations: observations(data.cases.flatMap((item) => SIDES.flatMap((side) => item.outputs[side]?.attempts ?? []))),
  };
}
