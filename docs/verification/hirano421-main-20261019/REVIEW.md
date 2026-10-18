# 独立2レビューの統合判断

## 入力と独立性

初回はcode `b7981181a1785dd84a2f4fe617f751acef346de2`、製品source `17e8a17a021d08a527d5086ec4854253194e68f7`、integration-04の同原本、同じ `review-prompt.md` と同じ起動messageを渡した。2名の完了まで相互回答を渡していない。主担当が全員完了後に統合した。

両者ともnative explorer、指定 `gpt-6.1-sol`／`high`。raw rolloutの実turn_contextで同model/effortを照合した。Aは `01a1508c-2220-7230-abe5-4507346558da`、Bは `01a1508c-3696-7de0-967d-6f827854e258`。各原文・実context・実行toolはGit外 `evidence/raw/reviews-initial/{a,b}.rollout.jsonl` と抽出JSONに保全した。Aはcritical0/warning2/nit0、Bはcritical0/warning3/nit0。

これは同一モデルの独立レビューで、モデル多様性ではない。sandbox danger-full-accessのためOS強制read-onlyを保証せず、役指示とtool実行ログを照合する。内部の推論深度は観測していない。

## 採否

| 指摘 | 担当 | 採否 | 根拠と対応 |
|---|---|---|---|
| Git source固定だけではignored buildの対応が残らない | A/B | Act on | prepare-buildはsource17e8・exit0だが原本04には実bundle hashがない。変更後は同sourceのbuild receiptと全配信/実行成果物の前後manifestを記録する。旧04へ後付けhashを実行時hashとして書き込まない |
| home layoutの園selectorが未測定 | A/B | Act on | homeだけ6入口linkであり受入表の園到達性を満たさない。園selectとhome navを同じhit計測へ追加する |
| logout/失効直後の旧表示消去を確認する前にgotoする | B | Act on | 遷移先だけ正常な偽陽性を防ぐ。現在documentで本人/園/全入力の不在を先にassertし、その後再訪でも不在をassertする |

Consider/Noted/Dismissedは初回なし。独立2名が挙げた3種を統合し、すべて検査の正確性を補う変更として採用した。実製品で旧表示残留や古いbundleを観測したという指摘ではない。

## コメント監査の適応

no-comments原文の専用Comment Sickoはこのskills-only環境に登録されていない。同じ固定diffの2独立reviewへ同じcomment-sicko基準を含め、別contextのfresh perspectiveとコメントの独立検査を維持した。2名とも対象4本のmjsに削除対象コメントなし、削除0、MUST KILL0。コメント専用の3人目は増やしていない。

## 未確認と再検証

レビューは読み取りで、サービス・ブラウザ再起動や動画の全時間再生はしていない。旧04の39/11は変更しない。採用修正後のcodeと結果を同じ2名へ同じ再レビュー入力で渡し、変更箇所と残る受入の正確性を確認する。最終判定は追記する。
