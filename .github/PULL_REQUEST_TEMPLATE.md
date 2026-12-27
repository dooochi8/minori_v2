## 追跡

- Linear イシュー ID（例: HIRANO-123）。この PR で完了条件をすべて満たすならタイトルに `(HIRANO-123)` を書く（マージで自動的に Done になる）。完了条件が残るならタイトルに ID を入れず、ここに `Part of HIRANO-123` と書く
- 既存 GitHub Issue に触れるとき: Refs #N（dooochi8/minori_v2。受入完了まで自動closeキーワードを使わない）

## Purpose


## Changes

- 指摘の台帳（`docs/harness/mistakes.md`）: この説明を、足した行の分類キー（例 `raw-timer`。複数はカンマ区切り）か、直した指摘がなければ「なし」に置き換える。レビューで指摘を直したら書き直す

## Out of scope


## 検証成果物

レビュアーはここを先に見る。形と添付先は docs/github.md の「検証成果物」。該当しない項目は「なし（理由）」と書き、空欄のまま残さない。

### テスト結果

- [ ] `pnpm verify` を実行した（終了コード、テスト件数、失敗時は失敗した検査名を書く）
- 追加・変更したテスト:

### 操作手順と結果

機能マップの画面ID・要素名で書く（例 `login › ボタン「ログイン」`）。`pnpm drive run` の `summary.md` の表を貼ってよい。

| # | 操作 | 期待 | 結果 |
|---|---|---|---|
|  |  |  |  |

- run / コミット:
- 未対応の入口と理由:

CI の証跡は、PR の Checks から CI の実行を開き、Summary の Artifacts の `drive-evidence-1`・`drive-evidence-2`（Drive scenarios の shard ごと）から落とす。失敗したシナリオは shard ごとに3本まで `trace.zip` と動画つきで撮り直す（撮れたものは `summary.md` に trace の行がある）。

### スクリーンショット

- [ ] 画面の変更はない
- [ ] 変更した画面のスクリーンショットを付けた（変更前と後、幅 1280 と 320）

### 状態遷移図

- [ ] 状態や画面遷移の変更はない
- [ ] 変更した状態遷移を Mermaid で示した（図の正本が docs/ にあればリンクする）

## UI changes

- [ ] 画面の変更はない。操作動画は付けない
- [ ] 画面を変更した。操作動画をPR本文またはコメントに付けた。動画はGitに入れない

## Risks and follow-ups

