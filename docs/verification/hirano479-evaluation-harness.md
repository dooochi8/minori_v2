# HIRANO-479 オフライン評価ハーネス

このPRは評価記録、匿名比較票、採点取込、集計、実評価計画を再実行するための道具を追加する。実APIを呼ぶコードはない。Dify資産は未取得、実評価は未実施、Rubricは未承認の原案、費用は未承認である。HIRANO-479全体の完了ではない。

正本は[評価Rubric](../requirements/v0.7/05-ai-feature-specs/evaluation-rubric.md)、[Dify台帳](../requirements/v0.7/05-ai-feature-specs/dify-inventory.md)、[Core 6仕様](../requirements/v0.7/05-ai-feature-specs/core6.md)。既存Prompt、Schema、Provider Adapter、フォーム、runnableは変更しない。

## 実行

Node 24を使う。追加依存、APIキー、Dify接続は不要。リポジトリのルートから実行する。

```sh
node scripts/core6-eval/cli.mjs plan
mkdir -p tmp/core6-eval
node scripts/core6-eval/cli.mjs inspect tests/fixtures/core6-eval/synthetic.json --out tmp/core6-eval/example
node --test tests/core6-eval.test.mjs
```

`--out`は存在しないディレクトリを指定する。既存出力を上書きしない。出力先は権限0700、ファイルは0600で作る。入力は16MiB以下のJSON、最大10,000件。画像は埋込PNGだけを受け付け、URL・任意パスを読み込まない。本文をHTMLやコマンドとして実行しない。画像のsignature確認は完全なデコード・品質検証ではない。

| 出力 | 用途 |
|---|---|
| `review.json` | 平野氏へ渡す匿名比較票。A/B、同じ入力、出典・添付参照、出力、未採点欄 |
| `audit.json` | 元記録。Dify/v2、Provider/model、Prompt/Schema/model policy版、出力参照、v2 Run ID、入力hash、順序seed、費用、時間を保持 |
| `summary.json` | 機能別の候補判定、欠測、採点件数、Attempt種別の集計。実評価・公開判定は未評価 |

レビュー担当には`review.json`だけを渡す。`audit.json`と`summary.json`は対応を明かすので、採点完了まで共有しない。比較票は順序seed、元case ID、Provider/model、版、参照ID、原価を含めない。入力・出典・添付・出力本文は評価対象なので改変しない。本文の自己紹介、参照名、画像内のロゴ等がProviderを示す場合は、準備段階で中立な比較データを用意し、その変更を監査記録へ残す。A/Bの秘匿は暗号化や、対応表を既に持つ本人に対する完全な盲検の保証ではない。

`review.json`の各candidateの`assessment`だけを編集する。テキスト軸は`purpose/factuality/completeness/readability/age_fit`、画像軸は`theme/line_weight/complexity/usability`。各点数は1〜5、欠測はnull。`safety_gate`は`unscored/pass/fail`、`missing_required`と`major_fabrication`はbooleanまたはnull。採点には`reason`とタイムゾーン付き`evaluated_at`を記入する。画像の重大な不適切表現も安全Gateへ記録する。

```sh
node scripts/core6-eval/cli.mjs score tmp/core6-eval/example/audit.json tmp/core6-eval/example/review.json --out tmp/core6-eval/scored
```

入力・seed・出力・候補順を変更した採点票は取り込めない。未取得出力は採点できない。未採点の比較票を取り込めば未採点になる。再評価用の新しい比較票は常に未採点から始まる。過去採点を残す場合は元の出力ディレクトリを保持する。

## データと判定

`synthetic.json`は5機能各1件、両側10出力を持つ完全な合成データである。実際の園・児童・Dify/Provider応答を含まない。画像は処理確認用の1px PNG。4点・Gate passは分岐確認用の合成値であり、平野氏による採点や画像品質の証拠ではない。実際のDifyデータがないcaseは`outputs.dify: null`で保持する。

`input_hash`は入力JSONをキー順で正規化したSHA-256。`data_ref`は匿名化データの監査参照。`required_sources`、`attachments`、`evaluation_date`、`reevaluate_on`を記録する。取得済み出力には版、出力参照、v2 Run ID、終了状態、Attempt配列、採点を必須とする。v2 Run IDはデータセット全体で一意とし、別case・別機能へ複製しても重複は拒否する。原価はUSD、処理時間はms。未取得値はnull、0は記録者が確認した値だけに使う。

Attemptの`kind`は`mock/replay/fault_injection/real_api`。`real_api`も過去記録を集計するための区分で、実行モードではない。合成データに`real_api`実績を混ぜることは拒否する。`actual_api_calls_by_harness: 0`はこのプログラムがAPIを呼ばない意味であり、入力記録に実API実績がないと推測する値ではない。入力された実績の真正性はこの道具では証明できない。

費用・時間は区分ごとに既知値の和、既知件数、欠測件数を出す。欠測があればtotalはnull、観測0件の平均・率・totalもnull。Mock・再生・故障注入の成功を実Providerの成功率へ加算しない。アプリ起因エラーは記録者の分類であり、ベータのRun成功率95%の分母とは別である。

機能別平均は両側が完成し、全軸・Gate・必須欠落・重大捏造の採点がある組だけを使う。比較候補の判定には全caseの採点と、各側の同じ版・Provider/model・実行種別が必要。安全Gate failが1件でもあれば`blocked_safety`。用途適合3点未満、重大捏造、v2平均低下、必須欠落率5%以上は`needs_review`。条件を満たす`candidate_met`も原案上の機械判定であり、実品質合格ではない。`evaluation_status`と`release_decision`は常に`not_evaluated`、Rubricは`draft`のままにする。

## 要件とTest ID

11章の要件追跡表から今回関連する11件を対応させた。これは追跡表への追加索引であり、元の受入条件やTest IDを置き換えない。`plan`の`requirements`に各要件の本ハーネスで確認する部分と、別試験が必要な部分を出す。

共通対応はREQ-APP-01/02/04、REQ-AI-01/02/04、REQ-SAFE-01、REQ-COST-01、REQ-QUALITY-01。画像はREQ-FILE-01、将来のunlimitedはREQ-AI-03も対応する。画面遷移・保存共有・認可・R2・実Provider・実台帳・実際の自動送信禁止は、このオフライン処理だけで受入完了にしない。

| Test | 機能 | 内容比較 | 信頼性の予定Run数 | 状態 |
|---|---|---|---|---|
| T-FEAT-01 | mail | 30〜50組 | 500 | 未評価 |
| T-FEAT-02 | seisaku | 30〜50組 | 500 | 未評価 |
| T-FEAT-03 | nurie | 30〜50組 | 100 | 未評価 |
| T-FEAT-04 | illust | 30〜50組 | 100 | 未評価 |
| T-FEAT-05 | unlimited | 対象外 | 対象外 | 2026-10-16決定により延期 |
| T-FEAT-06 | youroku | 30〜50組 | 500 | 未評価 |

30〜50組の内容比較と、テキスト各500・画像各100の信頼性試験は目的と分母を分ける。1%未満は観測目標であり真の失敗率の証明ではない。将来の報告では件数、条件、失敗分類、必要に応じた信頼区間を併記する。今回の5件のMockから品質・信頼性を保証しない。

## 費用・時間の提案

件数の出典はRubricとCore 6仕様。HIRANO-479本文の旧テキスト4App計画は、2026-10-16のunlimited延期に合わせて3Appと解釈した。計画JSONは`plan`で再生成できる。

| 試験 | テキスト生成 | 画像生成 | 合計 |
|---|---:|---:|---:|
| Dify/v2内容比較、各側1出力 | 180〜300 | 120〜200 | 300〜500 |
| v2のみ信頼性試験 | 1,500 | 200 | 1,700 |
| 重複再利用なし | 1,680〜1,800 | 320〜400 | 2,000〜2,200 |
| 条件一致したv2比較Runを全件再利用する案 | 1,590〜1,650 | 260〜300 | 1,850〜1,950 |

主要生成1回＋内部再試行最大1回を仮定すると、再利用なしで4,000〜4,400 Attempt相当になる。ただしDifyのノード・内部工程数は未取得なので、これは請求上限の確定値ではない。成功比較Runの入力、版、model、環境、受入条件が一致した場合だけ信頼性母数に再利用し、同一Runを二度数えない。別modelも500/100回試すなら、その分の件数を追加する。

2026-10-17 JSTに[Gemini公式価格](https://ai.google.dev/gemini-api/docs/pricing)と[Claude公式価格](https://platform.claude.com/docs/en/about-claude/pricing)を確認した。採用modelが未確定なので特定行の料金を固定しない。入力・出力Token単価、thinkingの課金対象、画像課金単位、Tool料金、適用日を採用時に再確認する。無料枠・Batch・cache割引は見積もりの前提にしない。

見積もり式は、side・feature・model・工程ごとに `Attempt数 × (入力Token × 入力単価 / 1e6 + 課金対象出力Token × 出力単価 / 1e6 + 画像課金 + Tool課金)` を合計し、保存等の費用を加える。画像Tokenと画像単価の二重計上はしない。JPY換算には為替と税の前提も必要。

Token量、具体model、Dify工程、画像単価、再試行分布、保存費、為替、税は未取得。したがって総額・承認予算はnull。無料や総額確定を意味しない。実APIを使う前にこれらを埋め、費用上限・途中停止額を平野氏に提示して明示okを得る。

採点時間は1組3〜5分という提案上の仮定で、150〜250組なら7.5〜20.8時間。API待ち時間、準備、再評価は含めず、実測値ではない。API処理時間の見積もりは未取得。

## 実評価前に人が判断すること

- Rubric・画像採点軸・閾値を事前承認する。現場職員・専門家のレビュー済みとは表示しない。
- 匿名化入力、必要出典、添付、Dify取得物と比較条件を確認する。
- model、価格適用日、Token量、工程数、費用上限、途中停止額を確定する。
- 試行数、比較Run再利用、故障注入、失敗時停止条件を決める。
- 実API実行に明示okを出す。本PRには承認後も実行可能になる隠れた経路はない。実行コードは後続PRで扱う。
