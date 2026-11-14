# 固定版の独立レビュー入力

日本語で回答する。HIRANO-421の検査資産を敵対的に読み取りレビューする。サービス起動、ファイル書込、Git変更、Linear操作、他chat送信、追加agent・別モデル起動は禁止。OS強制read-onlyの保証ではなく役指示として守り、実行した操作を列挙する。

## 意図と受入条件

製品コードを変更せず、固定mainのCore6入口、画像準備入口、園A→B→reload、Session復元・logout・実401、Role、375px通常／320px CSS文字200%、keyboardを50有限ケースで実測する。実createApp・build済みWeb・正式migration21本・使い捨てD1/R2・合成4user/2園・実Cookieを使う。メールのみmemory注入し、AIサービス／Providerは無注入、生成操作ゼロ。実Provider・実費・本番・実機・OS文字倍率・旧実200遅延配送競合を受け入れたとは扱わない。

赤を合格に変えず、実観測とfixtureの誤りを分離し、起動停止と原本を保全する。証拠偽陽性・偽陰性、計測範囲、通信境界、cleanup、再現可能性、過大な説明、複雑さ、コメントを監査する。製品側の赤の修正案を実装せず、今回の検査の正確性を判定する。

## 固定入力

- WT `/Users/norihitohirano/.codex/worktrees/hirano421-main-e2e/minori_v2`。
- 製品source `17e8a17a021d08a527d5086ec4854253194e68f7`。
- 検査code commit `b7981181a1785dd84a2f4fe617f751acef346de2`。`git diff 17e8a17a021d08a527d5086ec4854253194e68f7 b7981181a1785dd84a2f4fe617f751acef346de2 -- docs/verification/hirano421-main-20261019` を対象とする。review中のREADME・結果文書の追加は対象codeへ混ぜない。
- 原本 `docs/verification/hirano421-main-20261019/evidence/raw/integration-04/results.json`、SHA256 `e0d3ddee0d7fbd9674c58de6d71075b0b7911310faa1efd386ded8a2e6862663`。
- 同階層の `integration-04.json` は終了receipt、`integration-04.log` は生log。39passed/11failed、exit1。7園保持と4狭幅横溢れを失敗のまま保持する。
- 旧integration-01〜03の失敗原本も読取可。現コード／casesと原本sourceFilesを照合する。

## レビュー基準

`.agents/skills/interrogate/references/reviewer-prompt.md` のテンプレートにこの意図・固定diffを当てはめ、同 `rubric.md` と `code-quality-review.md` の全文を読み、該当する全観点で評価する。非該当の大規模設計は強制しない。コメントも `.agents/skills/poteto-mode/references/agents/comment-sicko.md` の基準で監査するが、独自agentは起動しない。不要な抽象・仮想的な一般化より、この有限検査の正確性を優先する。

## 出力

critical／warning／nitごとに、場所・具体的欠陥・実行経路と根拠・提案を構造化して返す。指摘なしも有効。未確認と検証限界を明記する。他レビュー結果を探さず、相互回答を参照しない。自身のsession UUID・rollout絶対path・実turn_contextのmodel/effortが取得できれば返し、取れなければ未知とする。内部推論深度は観測したと主張しない。成果はこの子の最終回答のみへ返す。
