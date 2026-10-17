# HIRANO-479 ハーネスの実行証拠

実施日 2026-10-17 JST。コード対象は`eb770612cf2ea868a39052a34f8967a489055dbe`。基準mainは`30e886e719f2253e6b7b55176031fda7f1c91fac`で、着手時のremote mainも同一だった。後続の本書追加は評価コードを変更しない。

専用worktreeは`hirano-479-evaluation-harness/minori_v2`、ブランチは`codex/HIRANO-479-evaluation-harness`。共有checkoutと他担当のコードは変更していない。

## 確認済みの振る舞い

Node v24.11.0で`node --test tests/core6-eval.test.mjs`を実行し、13件成功、失敗・スキップ0件。CLI統合テストは実プロセスを起動し、出力JSONと終了コードを照合した。実Provider、Dify、実際の児童・園データは使っていない。

| 振る舞い | 観測した結果 |
|---|---|
| 合成の正常比較 | 5機能が`candidate_met`。実評価は`not_evaluated`、Difyは`not_acquired` |
| 未採点・部分採点・片側欠測 | `not_evaluated`。対応平均はnull。欠測を0点にしない |
| 重大安全違反 | 相手側が欠測でも`blocked_safety` |
| 重大捏造・用途適合2点・必須欠落 | `needs_review` |
| 故障注入・保存応答再生 | 区分別に1件ずつ記録。Mock9件、実API0件。区分の成功を混ぜない |
| 費用・時間が未取得 | total・known_sumはnull、unknown_countに件数を記録 |
| 同seedの再実行 | 比較票がバイト単位で一致。入力caseの並べ替えでも表示順は一致 |
| 異なるseed・A/B採点 | 20seedで両側の先頭表示を観測し、各採点が元の正しい出力へ戻る |
| 採点票の改変 | 入力・seed・出力の異なる票は拒否。未取得出力への採点も拒否 |
| 不正入力 | hash不一致、欠落欄、範囲外/文字列得点、不明kind、未承認Rubric変更、延期機能、URL画像を拒否 |
| 壊れたJSON | 非0終了。JSON内の試験用secret文字列をエラーへ表示しない |
| Runの二重計上 | 同じv2 Run IDを別case・別機能へ複製した入力を、検証・集計・CLIの入口で拒否 |
| 出力保護 | 同じ出力先への再実行は非0終了。既存の証拠を上書きしない |
| 実API経路 | `live`コマンドを拒否。ライブラリ/CLIにProvider呼出・Adapter・network importなし |
| 価格計画 | 11要件とT-FEAT-01〜06を対応。延期と費用null・予算nullを保持 |

個別の`inspect`実行でも、5caseの出力を`tmp/core6-eval/demo`へ作成し、監査・比較票・集計を読み戻した。試験ログはworktree内の`tmp/core6-eval/focused-final.log`に保持する。これらはGit管理外である。

```sh
node scripts/core6-eval/cli.mjs inspect tests/fixtures/core6-eval/synthetic.json --out tmp/core6-eval/demo
node scripts/core6-eval/cli.mjs plan
node --test tests/core6-eval.test.mjs
```

`pnpm exec oxlint --deny-warnings scripts/core6-eval tests/core6-eval.test.mjs`、`git diff --cached --check`も成功した。最終版の`pnpm verify`・CIは、PRのチェックとHIRANO-479の終了コメントに実行結果を記録する。本書は未実施の全体検査を成功と扱わない。

## 独立レビュー

2名が同じ対象・受入条件を、相互回答を渡さず読み取りレビューした。双方が`exactKeys`でキーを`|`連結して比較すると、結合キーが複数の未採点軸を代用できる問題を再現した。実害のあるwarningとして採用し、キー配列の長さと各要素を比較する形に修正。2種類の結合キーを拒否する回帰テストを追加した。

修正後、両名とも`validateDataset/applyScores`の拒否と正常Fixtureの維持を再確認し、未解決の実害ある指摘なしと回答した。構造・no-comments・deslopの追加指摘はなかった。レビュー担当はファイル変更・外部接続・全体検査を行っていない。

PRの[自動レビュー](https://github.com/dooochi8/minori_v2/pull/116#discussion_r4301296800)では、異なるcase IDに同じv2 Run IDを複製すると二重集計できる指摘があった。採用し、データセット全体のRun ID一意性を検査する修正とCLI回帰テストを追加した。独立レビュー2名が追加差分を再確認し、正常採点と別Runの受理を維持しつつ重複を拒否すると確認した。

実起動`turn_context`は両方`model: gpt-6.1-sol`、`effort: high`で、要求と一致。Aは`01a14805-fa56-7702-8828-b73bbe39f759`、Bは`01a14806-3a9b-7a90-b34c-cc0f63952363`。親が記録を照合した。同一モデルなのでモデルの多様性はない。実装を担当した既存チャットは`gpt-6-astra / xhigh`。内部で適用された推論深度は未観測。読み取り限定は役指示とログによるもので、OS sandboxによる強制は保証していない。

このチャットは調整役から独立PR単位で委譲された実装担当のため、追加の設計・実装担当への再委譲は行わなかった。JSON CLIと既存Adapter統合を比較し、実API境界を持たない独立CLIを採用した。独立レビューと実物のCLI検証を維持した。新依存・外部連携の追加はなく、製品UI変更がないためブラウザ検証・操作動画は対象外。

## 未確認・残作業

Dify資産取得、平野氏の採点、Rubric承認、価格変数の確定、実API費用の明示ok、実Provider品質・信頼性、公開判断は未完了。比較票はJSONであり、画像の見やすい採点画面は実装していない。入力・本文の自己識別による完全な盲検は保証しない。後続作業は[利用方法と計画](hirano479-evaluation-harness.md)の人の判断事項に従う。HIRANO-479はDoneにしない。
