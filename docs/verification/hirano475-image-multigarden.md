# HIRANO-475 複数園の保存画像復元

2026-10-17 JST。PR118への追加修正。実Providerは呼ばず、架空のBetter Auth本人、ローカルD1/R2、注入したGemini応答と白い合成PNGを使った。実画像品質、実料金、本番配備、公開判断は対象外。

## 再現と修正

基準版 `ea545f56adf0b22436779c7f4eb78f0b010ac395` では、2園目の `empty-garden` で保存したRun `f3ce5785-cfd9-458f-8612-418d2f601b4c` のURLにrunIdだけが残った。再読込後の園は `preview-garden` に戻り、回帰runnerは次のassertionで失敗した。

```text
再読込後も生成元の非先頭園を保持する
actual: preview-garden
expected: empty-garden
```

失敗する実画面runnerを `22ac7d4` に先にcommitした。修正は `a45a03c` と `51ce4b9a70e5e7dc3b14ad8a24a8d7075d0e42b8`。URLへ `runId` と `organizationId` のペアを保持し、`selectImageRunGarden` が取得済み本人所属一覧内の園だけを選択する。汎用useGardensへquery変更を入力する案と比較し、不要な再取得・フォーム再mountを避ける画像route側の投影を採った。

手動園切替では両パラメータを削除し、本人・園のkey変更で旧入力・Run・画像を破棄する。共通hookはURL園と現在園の一致を取得条件に加え、Run応答の園・本人・機能照合と遅延応答のabort/scope guardを維持する。サーバーの本人・所属・Run園・private file認可は変更していない。園IDのない旧URLは復元せず、履歴へ案内する。共通契約は[画像Run・保存契約](hirano475-image-integration-contract.md)。HIRANO-476固有UIは変更していない。

別の有効園へURLを書き換えると、園不一致が認証再確認へ接続され、3秒間に詳細GET8件/Session GET9件、安定したエラー表示0件となることも実測した。詳細パーサーのidentity_mismatchは園不一致を表すため、この場合は本文を拒否してエラーを保ち、401だけで認証を再確認する。履歴APIの本人不一致時の再確認は維持した。

## 固定版の実画面証拠

対象製品コードは `51ce4b9a70e5e7dc3b14ad8a24a8d7075d0e42b8`。専用ブラウザーの単一ページを連続録画し、静止画連結や編集で置換していない。MP4は同じWebMのH.264変換。

- 2園以上の架空本人で非先頭園 `empty-garden` を選択し、入力・個人情報確認・生成を実行。
- Run `225c7705-557d-4750-aaa7-f7d0df6fbd07`、Artifact `artifact:225c7705-557d-4750-aaa7-f7d0df6fbd07`、file `generated:225c7705-557d-4750-aaa7-f7d0df6fbd07`。
- 再読込後も同じ園・Run・保存画像を表示。追加POSTは0件（合計1件）、入力は空に戻る。
- PNGは1024×1024、5,331 bytes。D1 receipt、R2再取得、ダウンロードのSHA-256はすべて `14b6aface443f0a41907ba4fb64a06ec593c0c7792f614333613ddfe0173423b`。消費は架空画像枠1件。
- 手動切替で旧画像・Run・URLペアを除去。別の有効園、所属外、削除済みを模した存在しない園ID、園IDなしの旧URLでは画像とdownload操作を表示しない。実際の園を削除する操作の証拠ではない。
- 別本人ではRunとprivate fileがともに403、画面画像0件。
- 実fixtureの200応答をtransportで遅延させ、園切替後に解放しても旧画像とRun URLが復活しない。APIの製品応答自体はモックしていない。

保存先（動画はGitへ入れない）:

```text
/Users/norihitohirano/.codex/visualizations/2026/10/17/01a147fe-5e26-7f33-b2aa-38c33c7d54c2/
  nurie-multigarden-continuous.webm
  nurie-multigarden-continuous.mp4
  nurie-multigarden-evidence.json
  nurie-multigarden-restored.png
  nurie-multigarden-download.png
  multigarden-agent-runtime-audit.json
```

動画は18.80秒、470frames、1280×900、音声なし。WebM SHA-256 `a90b2373f71c17bab29a6d513926f4f5df57bdf34eee3df4c774fad3734b0996`、MP4 `f9d4295d57cff2af27e7f1e896671b703b323015f7a09c57706c8bfbe5f87de8`。再生確認は同フォルダの証拠JSONに追記する。

## 回帰検証と独立レビュー

`apps/api/tests/helpers/hirano475-image-scope-browser.mjs` はループバック5476だけを受け付ける。Gemini fetchだけをfixture側で注入し、実Better Auth・D1・R2・HTTP・ブラウザーを通す。製品に公開test用APIや実Provider接続を追加していない。

```sh
pnpm --filter @minori/client build:web
node apps/api/tests/helpers/hirano475-image-preview.mjs --port=5476
# 別terminal。Playwrightは環境の既存runtimeを利用し、製品依存へ追加しない
HIRANO475_PLAYWRIGHT_MODULE=/path/to/playwright node apps/api/tests/helpers/hirano475-image-scope-browser.mjs --sha=51ce4b9a70e5e7dc3b14ad8a24a8d7075d0e42b8 --output=tmp/hirano475-integration/scope-final
```

関連30テスト、lint・型検査は成功。最初のpnpm verifyは、変更していないIndexedDBの50ms待ちテスト1件が時間切れとなりroot469/470で停止した。同じ固定版の単独20テストは成功したため、録画・変換処理終了後に全体を再実行した。失敗した試行は合格証拠にしない。必須pnpm verifyと最終HEAD CIの確定結果は、[PR118](https://github.com/dooochi8/minori_v2/pull/118) と同じ [HIRANO-475](https://linear.app/dooochi/issue/HIRANO-475) の結果コメントを正本とする。Git管理外の全体ログは `tmp/hirano475-integration/scope-verify-retry.log`。

独立レビュー2本の入力は同じ `ea545f5..51ce4b9`、別コンテキストで相互回答共有なし。両方ともcritical/warning/nitが0件。native explorerの実turn_contextは両方gpt-6.1-sol / xhighと照合した。内部の推論深度とOS強制readonlyは観測できたと主張しない。レビューは読み取りのみで、実動作の自己申告を合否根拠にしていない。

PRへのGUI動画添付は親の順次割当待ちで、本担当が兄弟tabやupload GUIを操作しない。旧64af/ea545の単一園動画と844件の結果は、今回の変更を含む新版証拠へ流用していない。Issueは完了条件全体の達成や本番公開を意味するDoneへ進めない。
