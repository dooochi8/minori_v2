import { FEATURES } from "./harness.mjs";

export const REQUIREMENTS = {
  "REQ-APP-01": { test_id: "T-APP-01", scope: "機能・入力条件の分離。画面遷移は別試験" },
  "REQ-APP-02": { test_id: "T-APP-02", scope: "対象5機能。unlimited延期を保持" },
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
export function evaluationPlan() {
  const common = Object.keys(REQUIREMENTS).filter((id) => !["REQ-AI-03", "REQ-FILE-01"].includes(id));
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
      comparison_cases: feature.active ? { min: 30, max: 50 } : null,
      reliability_runs: feature.active ? (feature.media === "text" ? 500 : 100) : null,
      status: feature.active ? "not_evaluated" : "deferred" })),
    volumes: {
      comparison: { paired_cases: [150, 250], dify_outputs: [150, 250], v2_runs: [150, 250], text_runs_both_sides: [180, 300], image_runs_both_sides: [120, 200] },
      reliability_v2_only: { text_runs: 1500, image_runs: 200, total_runs: 1700 },
      no_reuse: { text_generations: [1680, 1800], image_generations: [320, 400], total_generations: [2000, 2200] },
      reuse_all_eligible_v2_comparison: { text_generations: [1590, 1650], image_generations: [260, 300], total_generations: [1850, 1950] },
      maximum_attempts_per_generation_proposal: 2,
      no_reuse_attempt_ceiling: [4000, 4400],
    },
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
    time: { measured_ms: null, review_minutes_per_pair_proposal: [3, 5], review_hours_proposal: [7.5, 20.833333333333332],
      reason: "150〜250組×3〜5分の担当者仮定。API待ち時間・再評価・データ準備を含めない。実測ではない。" },
    human_gates: ["平野氏によるRubric・画像採点・合格閾値の事前承認", "匿名化入力とDify取得・比較データの確認", "model・価格適用日・Token量・工程数を埋めた原価上限と途中停止額の承認", "比較Run再利用条件と試行数・失敗時停止条件の承認", "実API評価を実行する明示ok。今回は実行経路なし"],
  };
}
