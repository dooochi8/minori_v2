# HIRANO-475 main統合後の検証

2026-10-17 JST。実Provider・実費・公開・deployは未実施。通常Manifestはrunnable:false。

## 対象版と統合

- 基準main: `a826d53c964a8c76710c1c7b4935caab57a1dd08`。PR117最終head `f2adacb47a018732065f99e899f23bf43e6d9944`と同一tree。
- PR118の旧head: `7acc112302d316a75944f0bcdd64e12afe3e1a3d`。旧上流境界は`a70a820d73908ac367cc09b3500ab555f34d4c0c`。
- 通常merge: `03f9ebf53c88eb4d3ba243c625ff14e24286d66e`（parents: 旧118 / main）。squash祖先差により実競合は9ファイル。118のrequest ID・attempt・AbortSignal・4096 policy・Artifact契約と、mainのasync PNG・不正IDAT・検査例外/期限/中断回帰を両方保持した。
- 修正後の製品固定版: `a8df624eeea21429a314f6e0da436bdf6dd5a3ea`。この文書の追加では製品・試験を変更していない。最終文書headとCIはPR本文・担当Issueに記録する。
- 専用branch: `codex/HIRANO-475-image-run-artifacts`。main直接push・rebase・forceは行わない。476固有画面は編集しない。

## 独立レビューで検出したID保持の修正

最初の独立2レビューで、PNG検査の例外・検査待ち中のtimeout/abortが受領済みresponseIdを失う経路と、現在契約に残る旧signal/依存説明を検出した。

既存試験へresponseIdを加えると、期待の`providerRequestId: 'request-1'`がactualに無い差分を再現した。親subtestを含む4件が失敗し、終了1。JSON受領時に形式検査済みIDをexecuteごとの状態へ確保し、race後の最終outcomeへ付与して解消した。不正・未受領IDは付けず、並行した実行へIDを混ぜず、未知・期限・中断を成功へ変えない。

修正後は型検査・Web/Worker dry-run build・関連66件が終了0、fail/cancelled/skip0。再レビューは同じa8dfを別contextで読み、両名critical/warning/nit0。両実turn_contextのgpt-6.1-sol/xhighを照合した。静的レビューのみであり、内部推論深度・モデル多様性・OS強制readonlyを保証しない。

## 修正後のHTTP実動作

注入したモック画像Providerと使い捨てローカルD1/R2で、`hirano475-image-preview.mjs --port=5476 --check`が終了0。

- Run `9265b912-6443-49fc-b61e-ab2f4601f8d9`はsucceeded/settled、PNG 5,331 bytes、本人download200、別本人403。
- 同じ冪等keyは同Runへ戻り、再生成は別Run `164a6699-0dff-4861-a90b-67b594c42331`。成功2枚で画像枠消費2、モックProvider呼出5。
- refused/emptyは失敗・精算済み・消費0。unknownはrunning/reconciliation_pending・消費0で、既知不受理へ推定しない。

## 修正後の実ブラウザーと連続動画

版管理した`apps/api/tests/helpers/hirano475-image-scope-browser.mjs`を、上記製品SHA、専用5476、正しいfixtureログの`--log`で実行し終了0。入力→確認→生成→自動保存→reload→同じ園/Run/画像→PNG downloadを実操作で通した。

- 2園目: `empty-garden`（合成所属）。Run `2119e8c7-d034-4862-aa82-a147fa153b13`、Artifact `artifact:2119e8c7-d034-4862-aa82-a147fa153b13`、file `generated:2119e8c7-d034-4862-aa82-a147fa153b13`。
- 1024×1024、5,331 bytes。D1/R2/download SHA-256は`14b6aface443f0a41907ba4fb64a06ec593c0c7792f614333613ddfe0173423b`で一致。操作中のPOSTは1、画像枠消費1。
- 手動園切替で旧Run/画像/URLペアを削除。別有効園・未所属/不在園・園IDなし旧URLでは画像0件。別本人のRun/fileは403、画面も画像0件。実200応答を園切替後まで遅延しても旧画像を復元しない。
- 不在園IDは削除済みを模した入力で、実際の園削除を操作した証拠ではない。

動画はPlaywrightの専用BrowserContextによる連続録画、無音、1280×900、10.88秒/272 frames。静止画の連結は行わない。白い合成PNGで保存経路を確認したもので、実AIの線画品質を確認した証拠ではない。WebMとMP4は同じframe数で、実ブラウザー再生はreadyState4・paused=false・currentTime>1・error=null。

- MP4: `/Users/norihitohirano/.codex/visualizations/2026/10/17/01a147fe-5e26-7f33-b2aa-38c33c7d54c2/nurie-main-integration-a8df/continuous.mp4`
- MP4 SHA-256: `5b1deeb79876b56301ac02b882b44777885374908485e3c0b22179d09a53ab29`
- WebM SHA-256: `c283abfc29ed441385a961ca9c26b2d3ec5c7da7718d3aca93e9ea3907757f9d`
- 同じdirectoryの`evidence.json`、`media-metadata.json`、`playback-check.json`、`download.png`、`restored.png`を保存した。動画はGitへ追加しない。PRへのGUI添付は調整担当の単独管理。

## 証拠の範囲と残る検査

専用worktreeのGit管理外`tmp/hirano475-main-integration/`へ、生ログ・終了コード・競合解消判断・main差分を保存する。関連は`request-id-{typecheck,green,focused,build}`、再現は`request-id-red`、HTTPは`http-check-final`、画面は`scope-browser-final`。

最初の03f9録画は旧fixtureログを照合先に指定し`assert.ok(storage)`で失敗した。失敗原本を保持し成功から除外。03f9の全体検査はレビュー修正のため明示停止（終了-15）し、全体成功には含めない。旧845件と旧51ceの18.80秒動画も統合後の証拠へ読み替えない。

この文書作成時点では、修正版に対する最終`pnpm verify`全体と最終head CIが残る。完了後の実counts・全工程・対象headをPR本文とHIRANO-475へ記録して読戻す。実Provider・費用・本番WorkerのCPU制限/中断・本番maintenance・公開判断は未確認で、HIRANO-475全体をDoneにしない。
