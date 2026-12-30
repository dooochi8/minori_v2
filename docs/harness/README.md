# 検証パイプライン（ハーネス段階2）

レビューの中心を「コードを1行ずつ読む」から「エージェントが実際に動かして作った検証成果物を見る」へ移すための仕組み。段階1（決定論的制約: `harness-check`、oxlint、境界チェック）の上に積む。段階の定義は dev-base の `docs/harness.md`「段階的な発展」、規範は [AGENTS.md](../../AGENTS.md#エージェント行動規範ハーネス)。

追跡は Linear の HIRANO-502（子: HIRANO-503〜506）。段階3の設計は HIRANO-507 で、[factory.md](factory.md) に提案としてまとめた（何も有効化していない）。段階3の B（並列のクラウドセッション運用。運用中）の手順は [parallel-sessions.md](parallel-sessions.md)。段階3の A（ファジング）の運用の決まりは [fuzzing.md](fuzzing.md)（ファザーは未実装）。開発速度の記録（HIRANO-511）は [speed.md](speed.md)。

## 構成

| 部品 | 置き場所 | 役割 | ずれの検出 |
|---|---|---|---|
| 機能マップ | [feature-map.md](feature-map.md)、`feature-map.json` | 画面・UI要素・ナビ・Feature Manifest の共通語彙 | `tests/feature-map.test.mjs` |
| 機能マップ生成 | `scripts/feature-map.mjs` | ルート定義・画面のソース・Manifest・検証レシピから生成 | 同上 |
| 検証レシピ | `.agents/skills/verify/features/` | 機能ごとの入口・操作・観測点 | 全画面のレシピ所属を検査 |
| ドライバ | `scripts/verify-app.mjs`（`pnpm drive`） | client・api の起動、doctor、前提データ、シナリオ実行、cleanup | `tests/verify-app.test.mjs` |
| シナリオ | `.agents/skills/verify/scenarios/` | Playwright で利用者の経路を操作し証跡を残す | シナリオとマップ・レシピの対応を検査 |
| 手順 | `.agents/skills/verify/references/runtime.md` | エージェントが初見で読む起動・証跡・後片付け | — |
| プロパティテスト | `tests/*-property.test.mjs`、`apps/api/tests/*-property.test.mjs` | 重要フローの不変条件をランダムな操作列で検査（[説明](property-testing.md)） | 反例を最小化して表示 |
| 状態遷移図 | [state-charts/](state-charts/) | 利用者から見たAI実行・オフライン下書き・招待の状態 | 図の状態・辺をコードと照合 |
| mutation testing | `tools/mutation/`、[mutation-testing.md](mutation-testing.md) | 製品コードを1か所ずつ書き換え、試験が誤りを見つけるかを測る。手動で使い、`pnpm verify` と CI には入れていない | 手動（`pnpm --dir tools/mutation mutate`） |
| モデル検査の提案 | [model-checking.md](model-checking.md) | TLA+ 等の費用対効果と段階（未実装） | — |
| テスト件数の下限 | `scripts/test-floor.mjs`、`scripts/ci-result.mjs`、`.github/workflows/ci.yml` の CI result | `pnpm test:root`・`test:api`・`test:db` は skip・todo があれば失敗し、CI では件数を job output に書く。CI result が root・API・DB の件数を、取り込み元の `main` で最後に通った CI の artifact `test-counts` と比べ、下回れば失敗する。正当に減らすときはコミットに `Test-Count-Decrease` を書き、人間がラベル `test-count-decrease` を付ける（手順は [verification.md](../verification.md#テスト件数の下限)） | `tests/test-floor.test.mjs`、`tests/ci-result.test.mjs`、`tests/ci-workflow.test.mjs` |
| main での CI の使い回し | `scripts/ci-reuse.mjs`、`scripts/ci-result.mjs`、`.github/workflows/ci.yml` の Reuse the pull request result | main への push で、親と内容が同じ PR の CI が通っているときだけ試験のジョブを省く。PR でジョブが省かれたら CI result が失敗する（条件は [github.md](../github.md#main-での使い回し)） | `tests/ci-reuse.test.mjs`、`tests/ci-result.test.mjs`、`tests/ci-workflow.test.mjs` |
| 変更した分岐の試験 | `scripts/branch-decisions.mjs`、`scripts/branch-match.mjs`、`scripts/measured-sources.mjs`、`scripts/branch-coverage.mjs`、`scripts/branch-records.mjs`、`scripts/drive-coverage.mjs`、`scripts/changed-branches.mjs` | CI の試験が通った分岐を記録し、main から変えた行の分岐に試験が届いた割合が基準を下回れば失敗する（範囲と限界は [verification.md](../verification.md#変更した分岐の試験)） | `tests/changed-branches.test.mjs`、`tests/branch-coverage.test.mjs`（ランダムに作ったプログラムで数え方を照合） |
| エージェント向け文書の棚卸し | [agent-claims.json](agent-claims.json)、`scripts/agent-text-inventory.mjs`（`.artifacts/agent-text-inventory/` に表を書く） | AGENTS.md の文ごとの分類と検査先、文書・スキルのバイト数と静的な到達性 | `tests/agent-rules.test.mjs` |
| 要件の Test ID の追跡 | `scripts/req-trace.mjs`、[req-trace-baseline.json](../../req-trace-baseline.json) | `requirements-index.json` の Must で P1 までの Test ID（Phase 0 の証跡対象は `verify-phase0-evidence.mjs` に任せて除く）が、テスト名（`test("T-XXX-01: …")`、静的な文字列）かシナリオの `export const testIds = [...]` から参照されているかを数える。未対応は baseline の一覧から増やさず、減ったら `node scripts/req-trace.mjs --prune` で縮める | `tests/req-trace.test.mjs` |
| 指摘の台帳 | [mistakes.md](mistakes.md) | レビュー指摘と繰り返すミスを分類キーで記録し、2回目で `mistake-to-rule` を起動する | `scripts/mistakes-check.mjs`（`tests/mistakes-check.test.mjs` と push 前の検査） |
| PR の品質指標 | [metrics.md](metrics.md)、`scripts/harness-metrics.mjs` | 期間内にマージされた PR の CI 失敗・指摘数・作成後の追加コミット・revert・ready までの時間を GitHub から読み取り専用で集計し、表と JSON を出す。取れない指標は「未取得」と出す | `tests/harness-metrics.test.mjs` |
| 公開リポの衛生 | `tests/public-repo-hygiene.test.mjs` | 追跡中のファイルに端末のホームの絶対パスや、アカウントのサブドメインを含む workers.dev の URL が入っていないかを検査する。ハッシュで固定した証跡（MANIFEST の対象と実行結果の原本）は除く | 同じ試験の検出の単体試験 |

## 流れ

```mermaid
flowchart LR
  code[routes.ts・画面・Manifest] --> gen[feature-map.mjs]
  recipes[検証レシピ] --> gen
  gen --> map[機能マップ]
  map --> agent[エージェント]
  agent --> drive[pnpm drive launch / run]
  drive --> evidence[summary.md・PNG・aria.yml・失敗時の trace と動画・--axe の axe.json]
  evidence --> pr[PRの検証成果物]
  pr --> human[人間のレビュー]
```

1. 画面やルートを変えたら `pnpm feature-map --write` で機能マップを更新し、担当レシピの `screens` を直す。忘れると `pnpm verify` のテストが落ちる。
2. 変更した機能のレシピを開き、`pnpm drive` で起動して全入口を操作する。
3. `summary.md` とスクリーンショットを、[GitHub手順の「検証成果物」](../github.md#検証成果物)の形でPRに貼る。人間はまず成果物を見て、気になった箇所だけコードを読む。

## 証跡の原則

- 実際の利用者経路を通す。前提データの seed は前提づくりとして分けて書く。
- 操作と結果の両方を残し、画面と一緒に API の状態コードや Cookie を確かめる。
- 失敗・未対応・未実施を成功として報告しない。証跡と動画は Git に入れない（`.artifacts/` は無視設定済み）。

## 既知の制約

- 通常の `launch` ではメール配送が `unavailable` で、AI App の `runnable` もすべて false。メール確認・招待の受け入れ・AI 実行は、`launch --synthetic` の run で画面から完了できる（確認メールと招待はローカルの受信箱へ、AI は mail・seisaku・youroku を固定の合成文面で実行）。実メール・実 Provider の証跡にはしない。
- CI の Drive scenarios (N/M) ジョブが、`pnpm drive:ci --shard N/M` で全シナリオを M 組に分けて合成モードで並列に回し、証跡を artifact `drive-evidence-N` に残す。失敗したシナリオは trace と動画つきで撮り直す。範囲と計測は [docs/verification.md](../verification.md) の「CI の drive 証跡」。
- a11y の機械検査は `--axe` を付けたときだけ走り、違反は失敗にしない。CI の drive では走らせない（[docs/verification.md](../verification.md) の「a11y の機械検査（axe-core）」）。
- 画像の App（nurie、illust）と renraku は合成モードでも実行できない。Safari・実機・VoiceOver は対象外（HIRANO-421 と iOS の各イシュー）。
- 段階1・2の導入状況と未検証の範囲は [docs/verification.md](../verification.md) に記録する。
