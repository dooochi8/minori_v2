import { FEATURES } from "./harness.mjs";

export const REQUIREMENTS = {
  "REQ-APP-01": { test_id: "T-APP-01", scope: "機能・入力条件の分離。画面遷移は別試験" },
  "REQ-APP-02": { test_id: "T-APP-02", scope: "対象6機能（最初のリリース）。unlimited延期を保持" },
  "REQ-APP-04": { test_id: "T-SAFE-01", scope: "下書き・人の確認。自動送信の有無は別実装試験も必要" },
  "REQ-AI-01": { test_id: "T-DIFY-01", scope: "版・比較出力参照。Dify撤去の実通信検証は別試験" },
  "REQ-AI-02": { test_id: "T-AI-01", scope: "Provider/model別記録。Capabilityの実接続は別試験" },
  "REQ-AI-03": { test_id: "T-SEARCH-01", scope: "将来unlimitedの出典と検索条件。今回は延期" },
  "REQ-AI-04": { test_id: "T-RETRY-01", scope: "Attemptの件数・分類。再送制御の実動作は別試験" },
  "REQ-FILE-01": { test_id: "T-FILE-01", scope: "画像出力参照。R2・権限・アップロードは別試験" },
  "REQ-SAFE-01": { test_id: "T-SAFE-02", scope: "重大安全違反を独立Gateで記録" },
  "REQ-COST-01": { test_id: "T-COST-01", scope: "Attempt原価と欠測。台帳精算の実動作は別試験" },
  "REQ-QUALITY-01": { test_id: "T-QUALITY-01", scope: "単独評価・原案・件数・限界・承認待ち" },
};
const COMPARISON_CASES = { min: 30, max: 50 };
const RELIABILITY_RUNS = { text: 500, image: 100 };
const REVIEW_MINUTES_PER_PAIR = [3, 5];
const MAXIMUM_ATTEMPTS_PER_GENERATION = 2;

function scaled(count, sides = 1) {
  return [count * COMPARISON_CASES.min * sides, count * COMPARISON_CASES.max * sides];
}
function shifted(range, value) {
  return range.map((item) => item + value);
}
function added(left, right) {
  return left.map((item, index) => item + right[index]);
}
function generations(text, image) {
  return { text_generations: text, image_generations: image, total_generations: added(text, image) };
}
function evaluationVolumes() {
  const active = Object.values(FEATURES).filter((feature) => feature.active);
  const textCount = active.filter((feature) => feature.media === "text").length;
  const imageCount = active.length - textCount;
  const textRuns = textCount * RELIABILITY_RUNS.text;
  const imageRuns = imageCount * RELIABILITY_RUNS.image;
  const textBothSides = scaled(textCount, 2);
  const imageBothSides = scaled(imageCount, 2);
  const noReuse = generations(shifted(textBothSides, textRuns), shifted(imageBothSides, imageRuns));
  return {
    pairs: scaled(active.length),
    volumes: {
      comparison: { paired_cases: scaled(active.length), dify_outputs: scaled(active.length), v2_runs: scaled(active.length), text_runs_both_sides: textBothSides, image_runs_both_sides: imageBothSides },
      reliability_v2_only: { text_runs: textRuns, image_runs: imageRuns, total_runs: textRuns + imageRuns },
      no_reuse: noReuse,
      reuse_all_eligible_v2_comparison: generations(shifted(scaled(textCount), textRuns), shifted(scaled(imageCount), imageRuns)),
      maximum_attempts_per_generation_proposal: MAXIMUM_ATTEMPTS_PER_GENERATION,
      no_reuse_attempt_ceiling: noReuse.total_generations.map((count) => count * MAXIMUM_ATTEMPTS_PER_GENERATION),
    },
  };
}

export function evaluationPlan() {
  const common = Object.keys(REQUIREMENTS).filter((id) => !["REQ-AI-03", "REQ-FILE-01"].includes(id));
  const { pairs, volumes } = evaluationVolumes();
  return {
    status: "proposal_not_approved", real_api_execution_available: false, evaluator: "hirano",
    baseline: "30e886e719f2253e6b7b55176031fda7f1c91fac",
    sources: {
      counts: "docs/requirements/v0.7/05-ai-feature-specs/evaluation-rubric.md",
      requirements: "docs/requirements/v0.7/11-requirements-traceability.md",
      policy: "docs/requirements/v0.7/05-ai-feature-specs/README.md",
      pricing_checked_jst: "2026-10-17",
      pricing: ["https://ai.google.dev/gemini-api/docs/pricing", "https://platform.claude.com/docs/en/about-claude/pricing"],
    },
    requirements: REQUIREMENTS,
    mapping: Object.entries(FEATURES).map(([feature_id, feature]) => ({ feature_id, ...feature,
      requirement_ids: [...common, ...(feature.media === "image" ? ["REQ-FILE-01"] : []), ...(feature_id === "unlimited" ? ["REQ-AI-03"] : [])],
      comparison_cases: feature.active ? { ...COMPARISON_CASES } : null,
      reliability_runs: feature.active ? RELIABILITY_RUNS[feature.media] : null,
      status: feature.active ? "not_evaluated" : "deferred" })),
    volumes,
    assumptions: ["比較は各入力をDify/v2各1出力で採点する計画", "信頼性はv2のみ。Difyにも行う場合は別途追加見積もり", "1主要生成・内部再試行最大1回の提案。Dify工程数は未取得なので上限確定ではない", "成功比較Runの条件が信頼性試験と一致した時だけ重複を除く。失敗・故障注入の水増しをしない", "Token量は未計測。入力・出力・thinking・画像・Tool・追加工程を採用modelの課金単位で計測", "Batch・無料枠・cache割引を前提にしない"],
    cost: {
      currency: "USD", total: null, approved_budget: null,
      variables: { text_model: null, image_model: null, dify_model_and_steps: null,
        input_tokens_per_attempt: null, output_tokens_including_thinking_per_attempt: null,
        input_usd_per_million: null, output_usd_per_million: null, image_usd_per_output_or_tokens: null,
        tools_and_storage_usd: null, retry_distribution: null, usd_jpy: null, taxes: null },
      formula: "各side・feature・model・工程のAttempt数 × (入力Token × 入力単価 / 1e6 + 課金対象出力Token × 出力単価 / 1e6 + 画像課金 + Tool課金) + 保存等。画像Tokenと画像単価を重複計上しない。",
      reason: "具体model・Dify工程・Token実測・画像課金単位が未確定。公式価格ページの閲覧はモデル採用・予算承認ではない。",
    },
    time: { measured_ms: null, review_minutes_per_pair_proposal: REVIEW_MINUTES_PER_PAIR,
      review_hours_proposal: [pairs[0] * REVIEW_MINUTES_PER_PAIR[0] / 60, pairs[1] * REVIEW_MINUTES_PER_PAIR[1] / 60],
      reason: `${pairs[0]}〜${pairs[1]}組×${REVIEW_MINUTES_PER_PAIR[0]}〜${REVIEW_MINUTES_PER_PAIR[1]}分の担当者仮定。API待ち時間・再評価・データ準備を含めない。実測ではない。` },
    human_gates: ["平野氏によるRubric・画像採点・合格閾値の事前承認", "匿名化入力とDify取得・比較データの確認", "model・価格適用日・Token量・工程数を埋めた原価上限と途中停止額の承認", "比較Run再利用条件と試行数・失敗時停止条件の承認", "実API評価を実行する明示ok。今回は実行経路なし"],
  };
}
