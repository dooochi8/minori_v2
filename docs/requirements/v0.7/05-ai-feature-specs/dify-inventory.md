# Dify移行台帳 — 未取得

ユーザーはDSL・Prompt等を取得可能と回答し、Computer Use利用を許可している。本台帳は収集計画であり、Difyへログイン・エクスポートした結果ではない。操作時は利用可能な接続・ブラウザ・権限を確認する。秘密鍵の値は収集文書やGitへ記録しない。

| ID | 機能 | Phase | DSL／Prompt | Tool／Knowledge | 入出力Fixture | 画面照合 |
|---|---|---|---|---|---|---|
| unlimited | minori AI | 1 | 未取得 | 未確認 | 未取得 | 未実施 |
| mail | メール返信 | 1 | 未取得 | 未確認 | 未取得 | 未実施 |
| nurie | ぬりえ生成 | 1 | 未取得 | 未確認 | 未取得 | 未実施 |
| illust | イラスト素材生成 | 1 | 未取得 | 未確認 | 未取得 | 未実施 |
| seisaku | 製作レシピ | 1 | 未取得 | 未確認 | 未取得 | 未実施 |
| youroku | 指導要録 | 1 | 未取得 | 未確認 | 未取得 | 未実施 |
| geki | 劇脚本 | 1 | 未取得 | 未確認 | 未取得 | 未実施 |
| denwa | 保護者電話対応 | 1 | 未取得 | 未確認 | 未取得 | 未実施 |
| otayori | お便り | 1 | 未取得 | 未確認 | 未取得 | 未実施 |
| hiyari | ヒヤリハット | 1 | 未取得 | 未確認 | 未取得 | 未実施 |
| kotoba | モンテ流言葉変換 | 1 | 未取得 | 未確認 | 未取得 | 未実施 |
| asobi | 保育あそび | 1 | 未取得 | 未確認 | 未取得 | 未実施 |
| mendan | 面談シナリオ | 2 | 未取得 | 未確認 | 未取得 | 未実施 |
| hattatsu | 発達特性サポート | 1 | 未取得 | 未確認 | 未取得 | 未実施 |
| mental | メンタルデトックス | 3 | 未取得 | 未確認 | 未取得 | 未実施 |
| harassment | ハラスメントチェック | 3 | 未取得 | 未確認 | 未取得 | 未実施 |
| skillup | スキルアップ | 3 | 未取得 | 未確認 | 未取得 | 未実施 |
| ehon | 絵本ソムリエ | 1 | 未取得 | 未確認 | 未取得 | 未実施 |
| manual | 園マニュアル | 1 | 未取得 | 未確認 | 未取得 | 未実施 |
| keihi | 経費精算 | 3 | 未取得 | 未確認 | 未取得 | 未実施 |
| text | 会議録音・議事録 | 3 | 未取得 | 未確認 | 未取得 | 未実施 |

## 収集する情報

App識別子、DSLファイルとhash、取得日時、入力の型・必須・既定値、Promptの全文と版、ノード順・分岐・再試行、使用モデル／パラメータ、Toolsの入出力、Knowledge原本と利用権限、出力Field、代表例、失敗例、依存サービスを記録する。APIキーは名前・必要権限だけを記し、実値はSecretsへ置く。

## 進め方

Phase 列の1は最初のリリース。2026-12-28 の本人の決定（HIRANO-835）で、増やした9つ（denwa、otayori、hiyari、kotoba、hattatsu、asobi、ehon、manual、unlimited）を1にした。2026-12-07 からは unlimited が「次のリリース」、denwa、otayori、hiyari、kotoba、asobi が2、hattatsu、ehon、manual が3だった（HIRANO-593）。それ以前は unlimited＝1、geki＝2。最初のリリースの15機能を先に収集・対比し、後続6機能（mental、harassment、skillup、keihi、text、mendan）は棚卸しまで。増やした9つを対比する件数は未定（[evaluation-rubric](evaluation-rubric.md)）。画面とDSLの不一致は差分に残し、エクスポートだけで完全取得としない。使われていないノードや複数LLM評価を、根拠なくそのまま再実装しない。

## Dify撤去の受入

v2実行コード・Secrets・通常ネットワークにDify依存がないこと。過去版の資料や本台帳のDifyという文字列を機械的に全削除することではない。全公開Featureは自前Handlerから実行し、再試行・Rollback先もv2の直API構成を使う。
