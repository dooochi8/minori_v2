# HIRANO-421 現mainの入口・園Session統合検証

2026-10-19 JST。限定E2Eは50件中39成功・11失敗、exit1。製品の受入成功ではない。固定版、実行原本、未達、fixture訂正、提出checkpointは[RESULTS.md](RESULTS.md)。

## 固定入力と責任範囲

- 製品基点は `17e8a17a021d08a527d5086ec4854253194e68f7`。開始時の専用worktree HEADと `git ls-remote origin refs/heads/main` が一致し、作業前差分なし。
- 専用worktreeは `/Users/norihitohirano/.codex/worktrees/hirano421-main-e2e/minori_v2`。ブランチは `codex/HIRANO-421-main-core6-e2e`。
- 書込対象は `docs/verification/hirano421-main-20261019/**` のみ。製品コード・正式migration・認証・共有依存・root設定は変更しない。
- LinearはHIRANO-421、UUID `2a3d0ee1-8e10-4ab7-9088-148aa535a6ce`、Team hirano、Project minori_v2、開始時In Progress。全体Doneにしない。
- 共有checkoutと旧session-activity worktreeは読取のみ。旧58ケース、PR #43の結果、未merge PR #125〜131を今回のmain成功へ転記しない。

## 今回の検証条件

実createApp・built Web・正式migration21本を使う。使い捨てlocal D1/R2、合成4ユーザー、園A/B、Role、実Session Cookieを用いる。メール配送だけmemoryへ注入し、AI services・実Providerは一切注入しない。今回生成操作をしないためlocalMock生成も行わない。

実APIはin-processのcreateAppを専用loopback HTTP bridgeから呼ぶ。Webはbuild/clientの実bundleを配信するが、製品の配信基盤そのものを受け入れたとは扱わない。拡張子なしURLへindex.htmlを返すSPA fallbackなので、未登録`/ai/unlimited`のHTTP200とrouterの404表示を区別する。HTTP404配信の検証ではない。

外向き通信はNode global fetchと専用ブラウザcontextのrouteで拒否・記録する。これはOS全体のpacket監査やChrome自身の背景通信の保証ではない。合成認証以外の実メール配送、AI Run、画像uploadを起動しない。

ホームからCore 6入口と画像準備への遷移、表示名とdisabledの意図、戻る・キーボード操作、園A→B→reload、Session復元、logout/401後の旧情報非復活、member制限を対象にする。375px通常と320px・CSS文字200%を測る。CSS文字倍率はOS Dynamic Typeの受入ではない。

実Provider、実メール、外部originへの試行、実費、remote、deploy、実機、Safari、Edge、VoiceOver、Phase 0全体の受入は対象外。外部通信0は実行後に計測した境界とともに報告し、未取得を0にしない。HIRANO-460/481の本人確認ゲートは維持する。

## 実行手順

1. 現実装・v0.7要件・既存fixtureを読み、有限ケースと注入境界を固定する。
2. 専有内に最小の起動fixtureと検査runnerを作る。空きportを確認し、使い捨てlocal D1/R2と実Cookieで起動する。
3. 同じD1を使ってHTTPとheadless Chromiumを操作し、代表フローを連続録画する。赤はfixture/前提/製品に分け、専有外を修正しない。
4. 検査コードをcommitで固定し、同じ入力・受入条件を独立explorer2本へ渡す。両方Sol 6.1/high、別context、相互回答なし。実turn_contextと原文を保全する。
5. 必要な専有内修正と再検査後、pnpm verifyを1回実行する。対象SHA・生log・終了コードを残す。
6. 通常push・base mainのPR作成と添付、自然最終headのCI取得を行う。merge/retarget/closeは禁止。CIがbilling/limitで開始前拒否なら原本を残し、無益なrerunをしない。
7. 同じLinear Issueへ限定結果・未達・成果物を記録し再取得する。manifest、動画hash、D1匿名ID、終了cleanupを対応付けて提出する。

## 手順の適応

poteto-mode、figure-it-out、verify、linear-workflow、how、show-me-your-workの日本語入口をファイル読取で適用する。Skill toolの代替であり、実物の起動・検証は省略しない。今回の成果は製品の新機能ではなく専有ディレクトリ内の検査資産で、既存fixture構造を再利用する。別のモデル解決器やランタイムは作らない。

指定された2本のSol独立レビューを使う。同一モデルなのでモデル多様性とは呼ばず、異なるモデル族を要求する原文のログレビューはユーザーのSol固定指示に合わせる。OS強制read-onlyは保証せず、役指示と実行ログを監査する。

## モデル確認

このchatの実turn_contextは `2026-10-18T19:02:37.422Z` に `model=gpt-6.1-sol`、`effort=high`、`approval_policy=never`、`danger-full-access`。内部で実際に適用された推論深度は観測していない。子の証拠は起動後に別途保存する。

## 現在の判定

最終実測integration-05は39成功/11失敗。独立Sol6.1/high 2レビューは補強後の同code/同原本で両者指摘0。最終必須pnpm verifyは942試験を含めexit0。製品コードの変更なし、Issue全体はpartial。PR/自然CI/LinearとmanifestはRESULTSの提出単位に従う。

`startup-03`は実migration・4人の実Session照合と停止に成功した。原本は`evidence/raw/startup-03.log`と同receipt。inline Node起動の`startup-01/02`と最小`binding-probe-01`はD1取得から進まず、専用プロセスを終了してSIGKILL receiptを保存した。同じfixtureを`.mjs`として起動すると成功したが、内部の停滞原因までは確定していない。失敗は後の成功で消さない。

ContextCompaction後に10/3のpstack相談を現在依頼と取り違えた。原文timestampと最新委譲を照合し421へ復元した。pstack点検で製品・設定・Linearの変更はなく、その検査結果を421の受入へ算入しない。

有限ケースは[cases.md](cases.md)。`integration-01`は初回実測であり、園selectorの完全一致誤りを含む。園の失敗分類は再検査で訂正し、初回の分類を製品欠陥の根拠にしない。`integration-04`はcode b798118に固定して終了した。2レビュー・最終verify・新PR/CIの状態はRESULTSの提出checkpointを参照する。

## 再実行

Node 24.11.0と既存のfrozen dependencies、同sourceのtypecheck/buildが必要。新依存を追加しない。Chrome制限port6000を使わず5999、競合時は5998/5997だけを明示選択する。既存ログを上書きしない新しいlabelを渡す。

```sh
HIRANO421_PLAYWRIGHT_MODULE=/absolute/existing/playwright/index.mjs \
  HIRANO421_BUILD_RECEIPT=/absolute/completed/build-or-verify-receipt.json \
  WRANGLER_SEND_METRICS=false node docs/verification/hirano421-main-20261019/record-command.mjs \
  integration-new node docs/verification/hirano421-main-20261019/run.mjs integration-new
```

結果は`evidence/raw/<label>/results.json`、raw logと終了receiptはその一階層上。known-product-gapもfailedのままで、非0終了にする。動画・スクリーンショット・raw logはGitへ追加しない。OS Dynamic Type、遅延した旧実200の競合配送、全園状態・全Role操作は未実施として残す。
