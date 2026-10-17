# HIRANO-476 イラスト画像接続の検証

2026-10-17 JST。作業中のcheckpoint。**ローカル検証・モック画像、実API未使用**。

## 対象版と境界

- 入力準備: `17d4039f6bf1205ebdf8a381cd5e777f9ed6e918`。
- 共通入力: PR118 `a785cdfd030b97187c72daaa381b6a97414207c2`。通常merge `68dff6592d0a65eff421e141fcd47cf3d73bca17`。
- PR117 `a70a820d73908ac367cc09b3500ab555f34d4c0c` と未マージPR114 `cab3d56e29569e0dc89fccadc75a7b9187ab7b9d` を含む。PR115非依存、mainへ入った扱いにしない。
- イラストUI接続: `d79a830fe274f32f9ee529f60b0997a5bb91dd1c`。
- 専用worktree: `/Users/norihitohirano/.codex/worktrees/hirano-476-image-flow/minori_v2`。
- branch: `codex/HIRANO-476-image-flow`。PR予定base: `codex/HIRANO-475-image-run-artifacts`。

変更はイラスト固有UI、route、対応テスト、証跡だけ。共通Run stateと画像表示/downloadは475のclientを使用する。確認前の入力変更は確認を取り消し、生成時には確認済みの正規化snapshotを渡す。園切替の確定時はrunIdを除いてscopeを更新する。

本番Manifestのrunnable:falseを維持。実Provider、実費、公開、deploy、画像共有は未実施。API側の回収receipt・長い入力の受付上限・期限後の冪等再送は475の修正版待ちであり、本版を最終API合格版とは扱わない。

## 検査と起動

型検査、lint、関連16件は合格。保存結果見出しの追加後はbuildが合格。最終統合版のpnpm verify・独立レビュー2本・最終SHA CIは未実施。

`pnpm build` 後、共通helper `apps/api/tests/helpers/hirano475-image-preview.mjs` を自分の統合worktreeで起動した。起動前に5475が空いていることを確認。他担当のprocessは停止していない。使い捨てローカルD1/R2と合成Providerを使い、終了時に破棄される。同一process内の再読込だけを保存復元の証拠とする。

- buildログ: `/tmp/hirano476-build-integration-d79a830.log`
- 共通HTTP検査: `/tmp/hirano476-http-check.log`、終了コード0。通常・他本人403・別Run再生成・拒否/空/不明を確認。ただしこの検査のfeatureはnurie。
- ブラウザfixtureログ: `/tmp/hirano476-browser-fixture.log`
- イラスト結果別の診断Run: `/tmp/hirano476-outcome-runs.json`

## 実画面の確認範囲

IAB・架空のowner/園を使用。空欄で内容欄へfocus、個人情報確認見出しへfocus、Tab/Enterで確認済み見出しへfocusを確認。確認だけではURLにrunIdがなく、画像も表示しない。

最初の生成ボタン操作は直ちにunknownとなり、再送を停止した。fixtureにこの操作の新Run記録がない。同じイラスト入力を診断HTTPから送ると202で受け付けられる。共通clientのsubmitImageRunがnative fetchをoptions.request(...)のreceiverで呼ぶことが原因候補。475側の確認・修正事項としてLinearへ記録済みで、476は二重実装しない。ブラウザからの生成を成功として報告しない。

診断HTTPから作った保存済みRun `b42adc7b-f3e6-40a0-8c63-50ba7183ca46` をイラスト画面のrunIdで開き、画像1枚の表示とPNGダウンロードを確認した。ブラウザ再読込で同じrunId/fileへ復元し、入力2欄は空に戻った。園切替後はrunIdと旧画像が消えた。

| 項目 | 実測 |
| --- | --- |
| Artifact | `artifact:b42adc7b-f3e6-40a0-8c63-50ba7183ca46` |
| file | `generated:b42adc7b-f3e6-40a0-8c63-50ba7183ca46` |
| PNG | 1024 × 1024、5,331 bytes |
| SHA-256 | `14b6aface443f0a41907ba4fb64a06ec593c0c7792f614333613ddfe0173423b` |
| 照合 | helperのD1 SHA、R2再取得SHAと、画面downloadのSHA/bytesが一致 |
| 消費画像枠 | helper記録で1 |

ダウンロード原本 `/Users/norihitohirano/Downloads/minori-image.png`、照合用 `/tmp/hirano476-downloaded-image.png`、検査結果 `/tmp/hirano476-download-evidence.json`。画面 `/tmp/hirano476-download-screen-d79a830.png`。白い合成PNGであり、実生成品質の証拠ではない。

拒否Run `bef5b3b9-49fb-41ce-b72e-d62579e04e65` は「この内容では生成できませんでした」と表示し、画像0枚・新入力確認前の再生成不可を確認。空Run `b7f1c72c-1c69-4b18-bd63-3aecadf8d71e` は「生成結果が空でした」、成否不明Run `a171e7bc-b54c-4eba-9011-b71e905be503` は「精算確認待ち」と表示し、いずれも画像0枚だった。成否不明では生成・入力・確認を無効にし、状態再確認は読取り表示へ進んだ。320×740pxでclientWidth/scrollWidthはいずれも305px、画像の表示幅は260.21875pxだった。viewportは検査後にresetした。本人切替・Session失効は確認中。

## 操作動画と残条件

入力からダウンロードまでの実操作の連続録画は未取得。静止画連結で代替しない。IABの公開capabilityに録画はなく、本担当はQuickTimeの録画パネルを取得できていない。権限設定の変更や他業務画面の収録へ拡大しない。

ブラウザからの生成・別Run再生成、失敗状態の残確認、本人切替、共通API修正版の固定統合、最終pnpm verify/独立レビュー2本/CI/PR/動画が残る。IssueはDoneにしない。
