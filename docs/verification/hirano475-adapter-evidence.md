# HIRANO-475 Adapterの検証証跡

## main取り込み後のasync追従

2026-10-17 JST。PR117のhead `a70a820d73908ac367cc09b3500ab555f34d4c0c`から、固定main `f851e77d6b608f4ae1b0fba8ee57699a88e19489`を通常mergeした。merge commitは`d3a53ee7267a1efa0ef3464db309dad8a245a066`。作業場所は専用worktree `hirano475-adapter-main-sync/minori_v2`である。

共通PNG parserの非同期化へ合わせ、`decodeResponse`を非同期にし、PNG検査と応答decodeの完了を待つ3行を修正した。これによりPNG検査の例外は既存のcatch内で`provider_result_invalid`へ正規化され、期限と中断の競合処理も検査完了まで適用される。既定factoryの非通信契約を維持する。

修正前は`pnpm typecheck`がPromiseの同期参照3エラーで終了2、Adapter試験は19件中15成功・4失敗で終了1だった。PNG検査例外の未処理rejectionも記録した。修正後のTypeScriptビルドと、Adapter・PNG契約・断片化・NurieとIllust両Runの関連試験59件は終了0、失敗・中断・skipは0件である。実Providerは呼ばず、注入mockだけを使用した。

全出力と終了コードは専用worktree内のGit管理外`tmp/hirano475-main-sync/`に保持する。再現は`repro-typecheck.log`と`repro-adapter-deterministic.log`、追従後の関連試験は`focused-typecheck.log`と`focused.log`である。追従後の`pnpm verify`全体の終了結果、独立レビュー、CIの対象headと結果はPR本文と担当Issueへ記録する。

## 初回検証の記録

以下は旧mainを基準にした初回検証の記録であり、今回の全体検証の成功を示すものではない。

2026-10-17 JST。基準mainは`30e886e719f2253e6b7b55176031fda7f1c91fac`。実装対象は`8ebc93ac1e026f3d7476ccdf5db4c0583a3af39a`で、以後の差分は検証文書のみ。

作業場所は専用worktree `hirano-475-gemini-image-adapter/minori_v2`、ブランチは`codex/HIRANO-475-gemini-image-adapter`。共有checkoutは読み取りだけに使用した。

## 実行環境と試験

Node `v24.11.0`、pnpm `11.19.0`。既存lockfileで依存をインストールし、新しい依存は追加していない。

| 検査 | 実行結果 |
| --- | --- |
| `pnpm lint` | 成功 |
| `pnpm check:boundaries` | 成功。6 packageの境界検査 |
| `pnpm typecheck` | 成功 |
| `pnpm verify`内の基本テスト | 431件成功、失敗・中断・skip 0件 |
| 追加Adapter試験 | 基本テスト内の15件に含まれる。注入fetchだけを使用し、global fetch呼出0件を検査 |
| Nurie/Illustとの互換性 | 同じAdapterから、合成1024×1024 PNG1枚を両実行関数のcompletedへ変換 |
| 差分検査 | `git diff --check`成功。変更はAdapter、Manifestの画像契約、直接関連試験、検証文書 |

`pnpm verify`全体の終了結果とCIの対象head・結果は、PR本文と[担当Issue HIRANO-475](https://linear.app/dooochi/issue/HIRANO-475/core6-nurie-ぬりえ画像を生成できるようにするainurie画像adapter含む)に記録する。基本テストの成功だけで全体の成功とは扱わない。

全出力はworktree内のGit管理外`tmp/hirano475-adapter/verify-final.log`に保持する。レビュー修正前の検査は途中で明示中断し、`verify.log`に保持した。この中断試行は合格証拠に含めない。

追加試験は、正常1画像、text併記、thought画像、empty、明示拒否、HTTP 400・401・403・404・429・408・504・5xx・302・202、不正JSON・UTF-8・MIME、複数画像・候補、非PNG、寸法・Base64・本文上限、通信・本文の例外、送信前・送信中の中断、fetch・本文のtimeout、遅延応答の破棄、同時Runの独立性を実行する。鍵・元入力を返却しないこと、予算を増やさないこと、runnableがfalseであることも検査する。

## 独立レビューと修正

2本は同じ目的・対象ファイル・受入条件を別コンテキストで読み取り、相互回答は渡していない。両者の終了後に親が統合した。コメント監査は同じ独立レビューへ統合し、指摘・理由・対象行を要求した。書込は主担当だけが行った。

| 担当 | ランタイム記録のID | model / requested effort | 結果 |
| --- | --- | --- | --- |
| 設計A | `01a14800-2fa9-7c02-9a9b-f54e67fc6e8e` | `gpt-6.1-sol / high` | 専用factory案。採用 |
| 設計B | `01a14800-54b1-74b1-873c-113772aa9873` | `gpt-6.1-sol / high` | 既存factory統合案。内部decode分離を採用 |
| レビューA | `01a14806-9749-79f0-858f-30613afcc179` | `gpt-6.1-sol / high` | 実害指摘なし。説明コメント1件の削除候補を採用 |
| レビューB | `01a14806-af63-7863-9652-79a18c010b01` | `gpt-6.1-sol / high` | タイマー未実行時の期限超過を指摘。採用して修正 |

親が各sessionの`session_meta`と`turn_context`を照合した。同一モデルによる独立レビューで、モデルの多様性はない。内部で適用された推論深度は観測していない。主担当チャットは`gpt-6-astra / xhigh`。explorerは読み取り指示と記録を監査したもので、OS強制のread-onlyを保証しない。

期限超過の再現試験は、修正前に期待`acceptance_unknown/provider_timeout`に対して実際は`succeeded`となり失敗した。修正後は本文読取と結果確定時にも時計を照合する。再現試験と互換性試験24件が成功し、その後の基本テスト431件にも含まれる。再レビューでは両者とも追加の実害指摘なし。通常応答テストだけの期限を30秒へ延ばし、並列検査時の性能を合否条件に混ぜない。期限専用試験の10msと時刻モックは維持した。

## 確認した境界と未確認

送信先固定、リダイレクト拒否、鍵のヘッダー格納、必須通信注入、無効設定の拒否、入力・応答の上限、rawエラーの非返却、内部再送なしを確認した。search-firstで標準fetchと公式SDKを比較し、薄いREST変換に追加依存は不要と判断した。

実API、実費、本番Worker、モデル提供状況、画像品質、厳密PNG検査の完成、R2保存、精算、UI操作、公開は未確認または対象外。[接続契約](./hirano475-adapter-contract.md)に次のPRが必要とする設定・トークン予算・PR114依存を記録した。HIRANO-475全体をDoneにはしない。

## PR118への引継ぎ

PR117の最終head `f2adacb47a018732065f99e899f23bf43e6d9944`はローカル/CIとも818件・必須検査が成功し、main `a826d53c964a8c76710c1c7b4935caab57a1dd08`へsquash mergeされた。PR118はこのmainを通常mergeして再検証する。上記の59件・818件はPR117の証拠であり、PR118統合後の全体検証・実画面・保存経路の証拠へ読み替えない。
