---
feature: ai-compose
screens: mail, seisaku, nurie, illust, youroku, shared-form, image-prep
---

# AI App の入力画面

Core 6 の各Appは、材料を入力し、個人情報の確認を経て実行を受け付け、結果を下書きとして編集する。現在は Feature Manifest の `runnable` がすべて false で、実Providerへの実行は公開していない。画面は入力・確認・編集と、受付不明や再確認などの状態表示を持つ。

## Sub-features

- `compose-mail` `/ai/mail`「メール返信を整える」。件名・本文の編集とコピー、確認済みの元出力の取込。
- `compose-seisaku` `/ai/seisaku`「製作レシピを整える」。
- `compose-nurie` `/ai/nurie`「ぬりえを整える」。画像生成の状態表示。
- `compose-illust` `/ai/illust`「イラストを整える」。
- `compose-youroku` `/ai/youroku`「指導要録を整える」。未公開の表示「この機能はまだ公開されていません」。
- `compose-shared-form` `/ai/shared-form`「フォームの共通画面」。編集と版、共有。
- `compose-image-prep` `/image-prep`「画像を準備する」。1枚の画像の準備。
- `compose-privacy` 全Appで見出し「個人情報の確認」とボタン「確認へ進む」「確認して続ける」。
- `compose-leave-guard` 入力中に離れると確認を出す（「編集を続ける」）。

## How to get to it (user POV)

- ホームのカードで「入力画面を開く」を選ぶ（minori AI は「準備中」で開けない）。
- ホームのボタン「画像を準備する」。
- AI結果の詳細から元の結果を開く（`/ai/mail?sourceRunId=...&organizationId=...`）。

## Driving it with verify-app

Preconditions:

- `seed-user --verified --garden 検証ひまわり園 --role owner` 済み。

- **全入力画面の到達。** `node scripts/verify-app.mjs run screens-smoke`。7画面それぞれのタイトルとスクリーンショットを残す。
- **実行の成功。** `launch --synthetic` と `seed-user --verified --garden 検証ひまわり園 --role owner` のあと `node scripts/verify-app.mjs run ai-mail-generate`。`mail › ボタン「確認へ進む」`「確認して続ける」で「入力内容を確認しました」、`mail › ボタン「返信文面を生成」`で受付202、合成Providerの件名「園庭開放の中止について」が「生成した返信文面」に出る。下書きエディタ（「下書きの編集と保存」）がエラーなしで開き、「下書きを保存しました。」になる。続けて `runs` の一覧と `run` の「結果本文」を確かめる。
- **再生成と編集の引き継ぎ。** 同じ前提で `node scripts/verify-app.mjs run ai-mail-regenerate`。下書きの件名を編集して自動保存したあと、`mail › ボタン「返信文面を再生成」`の「編集内容を引き継ぎますか？」で「編集を引き継いで生成」を選ぶと、新しい run の下書き（revision 1）が編集した件名になる。「以前の結果の編集へ戻る」で最初の run の保存済み下書き（revision 2）に戻り、「新しい生成結果を使う」では生成した件名になる。再生成の直後、新しい run の結果が出るまでエディタは前の run の下書きを表示しているので、revision で切り替わりを待つ。
- **入力と確認（mail 以外）。** シナリオは未作成。各画面の見出しとボタン名は[機能マップ](../../../../docs/harness/feature-map.md)の「画面ごとのUI要素」を使う。

## Gotchas

- 通常の `launch` では `runnable` が false のため、実行の成功は画面から確かめられない。`--synthetic` のrunだけ `mail` が実行でき、出力は固定の合成文面。品質や実Providerの挙動の証跡にしない。ほかのAppの実行は未対応。
- 実Provider・実費の呼び出しはしない。ローカルの API には Provider の鍵を設定しない。
- 離脱確認はブラウザの `beforeunload` とアプリ内ダイアログの2種類がある。`page.goto` での移動は前者を起こす。
