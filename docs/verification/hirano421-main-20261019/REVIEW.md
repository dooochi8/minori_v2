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

## 修正後の最終判定

code `adc6f9967f6abb616927e9cebef6519adf2aaf13` と完成したintegration-05原本を、同じ `review-final-prompt.md`／同じmessageで再レビューした。2名の完了後に統合し、A/Bともcritical0/warning0/nit0。3種の指摘をコードと原本の両方で解消確認した。初回の指摘を削除せず上表へ保持する。未解消の検査指摘なし。

両者は276 build成果物、検査3ファイル、正式migration21本、動画2本のhash/sizeを照合。生logの全50caseと結果配列、39pass/11fail、exit1、現在documentのimmediateと再訪結果、home8対象を確認した。指摘なしは製品11失敗の解消ではない。

再レビューの実turn_contextはA `2026-10-18T19:53:12.079Z`、B `2026-10-18T19:53:16.410Z`、ともにmodel gpt-6.1-sol／effort highと主担当が原本照合した。原文2回分と実contextは `evidence/raw/reviews-final/{a,b}.rollout.jsonl`／抽出JSONへ保存した。rawはGit外、最終manifestへhash/sizeを含める。実行ログの抽出形式に依存せずrawを正本とする。

同一codeと実行原本に対する有効な2レビューは、後のRESULTS/PR説明だけの更新で再起動しない。実Provider・実費・本番・実機・OS文字倍率・旧実200遅延競合、動画全時間再生は未実施のまま維持する。

子のtool記録は `custom_tool_call` 形式だった。抽出JSONの初版 `calls:[]` は `function_call` だけを選んだ抽出不足であり、操作ゼロの意味ではない。rawからA10件・B13件を改めて抽出した `.tool-audit.json` を監査正本とし、すべてexec経由の読取・照合で、書込/サービス/追加agent等の呼出しは観測しなかった。OS強制の証明にはしない。親のnative dispatch原本はmessage文字列が暗号化されているため復号せず、発行した共通の平文指示は `review-dispatch-contract.json` に親作成記録として別保存した。
