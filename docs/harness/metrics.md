# PR の品質指標（HIRANO-553）

エージェントの PR の品質を、GitHub の記録から週ごとに数える。自動マージ（段階3c、[factory.md](factory.md)）の判断（HIRANO-538）と、並列運用（[parallel-sessions.md](parallel-sessions.md)）の止める条件の根拠にする。閾値はここでは決めない（所有者が決める）。

## 使い方

```bash
node scripts/harness-metrics.mjs --since 2026-12-08 --until 2026-12-15
node scripts/harness-metrics.mjs --since 2026-12-08 --until 2026-12-15 --format json
```

- `--since` と `--until` は JST の日付。`--since` の日の 0 時から、`--until` の日の 0 時の前までにマージされた PR を数える。省くと、実行した日の 0 時（JST）までの7日間になる。
- `--format` は `md`（既定。Markdown の表）か `json`。標準出力に書く。
- `--repo`（既定 `dooochi8/minori_v2`）と `--base`（既定 `main`。revert を探すブランチ）も指定できる。
- GitHub は `gh api`（REST）で読むだけで、書き込まない。認証は手元の `gh` の認証をそのまま使い、token をリポジトリやファイルに保存しない。
- PR の一覧を読めないときは終了コード 1 で止まる。それ以外の取得の失敗は、その指標を「未取得」にして理由を表の下に出す。0 にはしない。

## 指標の定義

対象は、期間内にマージされた PR（マージ先は問わない）。

| 指標 | 定義 | 取得元 | 未取得になる場合 |
|---|---|---|---|
| CI 失敗 | PR のコミット（`pulls/{n}/commits` の SHA）で動いた `ci.yml` の `pull_request` の実行のうち、結論が `failure` か `timed_out` の attempt の数。再実行で上書きされた前の attempt も数える。下の「CI 未起動」は除く | `actions/workflows/ci.yml/runs`、`actions/runs/{id}/attempts/{n}`、`.../attempts/{n}/jobs` | 実行の一覧、PR のコミット、失敗した attempt のジョブのどれかを読めない |
| CI 未起動 | 失敗した attempt のうち、失敗したジョブがすべてステップ 0 のもの。Actions の支払い上限などでジョブが始まらなかった失敗で、コードの失敗ではない | 同上 | 同上 |
| 指摘（本文の表） | PR 本文の `## レビュー` で始まる節（「レビューと対応」など）にある最初の表の行数（見出しと区切りの行を除く）。採らなかった指摘の行も数える。thermos、Opus のレビュー役、人の指摘を同じ表に書く運用（[GitHub手順のレビュー](../github.md#レビュー)）を前提にする | `pulls?state=closed` の `body` | その節がない、または節に表がない（箇条書きや文章で書いた記録は数えない） |
| 行コメント | GitHub のレビューの行コメントのうち、返信でないものの数 | `pulls/{n}/comments` | 読めない |
| 作成後の追加コミット | PR のコミットのうち、コミット日時が PR の作成より後で、親が1つ（main の取り込みのマージでない）ものの数。この運用では PR を Draft で作ってからレビューするので、レビューと CI の失敗への対応のコミットの目安になる | `pulls/{n}/commits` | 読めない |
| revert | マージより後の `--base` のコミットに、`This reverts commit <マージのコミット>` か、`Revert "<PR のタイトル>` で始まるメッセージがある。集計した時点までの結果で、後の週に revert されると変わる | `commits?sha=main&since=...` | 読めない |
| ready まで（分） | PR の作成から、最後の `ready_for_review` までの分。Draft を経ていない PR は 0 | `issues/{n}/timeline` | 読めない |
| 並列の競合 | 並列運用で PR どうしが競合した回数 | なし | 常に未取得。[parallel-sessions.md の試行の記録](parallel-sessions.md#試行の記録) は機械で読める形ではなく、HIRANO-541 で記録の置き場所が決まったら読む |

週の集計は、取得できた PR だけで、合計・1以上の PR の本数・中央値（ready は中央値だけ、revert は本数）を出す。取得できなかった PR があれば「（n/m 本で取得）」と書く。

## 限界

- 人とエージェントは同じ `dooochi8` のアカウントで操作するので、指標から人の手作業を分けられない（[speed.md](speed.md) の「取れなかったもの」と同じ）。
- 実行の一覧は、GitHub の検索の上限（1回の条件で 1000 件）を超えると欠ける。期間を1週間にすればこの上限に届かない。
- レビューの記録の形（表・箇条書き・文章）は PR ごとに違い、表で書いていない PR の指摘は未取得になる。2026-12-08〜14（JST）にマージされた 74 本では、36 本で取得できた。

## 週次の記録

毎週月曜（JST）に、前の週（月〜日）を集計して Linear に残す。

1. `node scripts/harness-metrics.mjs --since <前週の月曜> --until <今週の月曜>` を実行し、表を得る。
2. 表を、HIRANO-511（[SPEED] 開発スピードを上げる）にコメントとして Linear MCP の `save_comment` で書く。HIRANO-511 が Done になった後の置き場所は所有者が決める。独自の API ラッパは使わない。
3. コメントを `list_comments` で読み戻し、表が欠けずに入ったことを確かめる。
4. 未取得の指標があれば、理由をコメントにそのまま残す。0 に書き換えない。
