# EmilのUI・アニメーションスキル

[emilkowalski/skills](https://github.com/emilkowalski/skills)の全13本を収録。2026-09-28 JST、commit `d16ebe60d09a5ba2afcb7054ede9d0a10c9f6128` に固定。HIRANO-417。

既存の `emil-design-eng` はUI全体の仕上げに使い、具体的な用途は以下から選ぶ。

| スキル | 用途 |
|---|---|
| `animate` | Web UIのアニメーションを目的・速度・イージング・割り込み・終了動作から設計して実装する。 |
| `animate-expo` | React Native・Expoの動き、ジェスチャー、画面遷移、触覚フィードバックを実装・改善する。 |
| `animation-vocabulary` | 曖昧に説明された動きや視覚効果を、正確なアニメーション用語へ言い換える。実装は行わない。 |
| `apple-design` | Appleの設計原則をWeb UIへ応用し、ジェスチャー・慣性・階層・文字組みを実装またはレビューする。 |
| `ask-sonner` | Sonnerの導入・トースト表示・スタイル調整や表示不具合を調査し、依頼範囲で修正する。 |
| `find-animation-opportunities` | 画面やコードから動きを加える価値がある箇所と動かさない箇所を提案する。読み取り専用で実装は行わない。 |
| `improve-animations` | 既存アニメーションを監査し、優先順位付きの改善計画を作る。ソースコードの修正は行わない。 |
| `mobile-native` | モバイルWebのタップ・hover・viewport・safe area・入力拡大などを改善し、自然な操作感にする。 |
| `pick-ui-library` | 明示呼び出し時だけ、UIの用途に合うライブラリをEmilの候補集から比較・提案する。導入は別途依頼範囲で判断する。 |
| `prototype` | 明示呼び出し時だけ、UIの複数案と切替プレビューを作る。採用案の本実装への反映はユーザーの選択後に行う。 |
| `review-animations` | 明示呼び出し時だけ、動きの速度・基点・頻度・割り込み・性能を厳しくレビューする。レビューだけで実装を変更しない。 |
| `write-swift` | Swiftの実装・レビュー・移行で、値型・並行処理・メモリ管理・性能・テストを確認する。 |

Codexでは `$animate`、Claude Codeでは `/animate` のように呼び出す。次のターンから利用でき、一覧が更新されない場合は対象リポジトリで新しいチャットを開く。

各パッケージに日本語の入口、改変しない上流原文・付属資料、MITライセンス、固定commitと原文SHA256を保存。review-animations / pick-ui-library / prototypeの明示呼び出し条件を保持。導入はスキルの実行や依存追加を意味しない。更新は自動で行わず、上流との差分を確認して両リポジトリへ反映する。
