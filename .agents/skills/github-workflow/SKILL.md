---
name: github-workflow
description: minori_v2のGitHub Issueを確認・作成・更新し、共有Projectの進捗と実装・検証結果を結ぶ時に使う。
---

# GitHub開発運用

最初に [リポジトリ規約](../../../AGENTS.md) と [GitHub手順](../../../docs/github.md) を読む。開発Issueの正本は `dooochi8/minori_v2`、進捗は [共有Project #3](https://github.com/users/dooochi8/projects/3) の Status。GitHub Free・追加予算0を維持する。既存認証の native `gh` を使い、Issue/PRの全コマンドに `--repo dooochi8/minori_v2` を明示する。新しいwrapper/API、tokenの追加scope、Actionsや有料アプリによる同期は導入しない。

1. `gh issue list --repo dooochi8/minori_v2 --state all --limit 1000` で同じ成果のIssueを確認する。旧HIRANO番号は `docs/github-issue-map.json` から移行先を解決する。取得上限・検索漏れを不存在扱いしない。対象は `gh issue view N --repo dooochi8/minori_v2 --comments` で本文・URL・状態を読む。
2. 説明・相談・読み取りだけのレビューでは自動起票しない。実装では既存Issueを使い、なければ目的・範囲・完了条件・要件ID/Test ID・依存を `templates/github-issue.md` で本文ファイルにまとめる。
3. `gh issue create --repo dooochi8/minori_v2 --title "成果" --body-file /tmp/minori-issue.md` で作成し、返った番号を `gh issue view N --repo dooochi8/minori_v2 --comments` で読み戻す。URL・repo・本文を照合する。
4. 新規Issueは必ず GitHub UI の Projects から共有Project #3へ割り当て、Projectを開き直して同じIssueのURLと Status を確認する。これは `life`、`dooochi-blog`、`minori_v2` の3repoすべてに適用する。現在のgh認証にproject scopeがないためUIを使い、token/scope追加を要求しない。未割当・未確認ならその事実を残し、完了扱いしない。
5. Project Status は未着手 `Todo`、着手 `In Progress`、人の確認待ち `In Review`、受入条件と必要な実環境確認を満たして `Done`。変更前に対象を確認し、UI更新後に同じ行を開き直す。Issueの `open` / `closed` は別の状態。受入未達はopenを保つ。
6. `codex/issue-N-short-slug` のブランチまたは独立worktreeで実装・検証する。PR本文は受入完了まで `Refs #N` とし、自動closeキーワードを使わない。PRのマージだけでDoneやcloseにしない。既存のmerge・deploy・実費利用の承認条件は変更しない。
7. `gh issue comment N --repo dooochi8/minori_v2 --body-file /tmp/minori-result.md` で変更・検証・未達・成果物を記録し、同じIssueを `gh issue view N --repo dooochi8/minori_v2 --comments` で再取得する。受入条件を満たした場合だけ ProjectをDoneへ変更して確認し、`gh issue close N --repo dooochi8/minori_v2 --reason completed` の後に再取得する。

書込の結果が不明なら現在のIssue・コメント・Projectを先に取得し、反映済みかを確かめる。盲目的に再試行しない。本文の更新は `gh issue edit N --repo dooochi8/minori_v2 --body-file /tmp/minori-issue.md`。変更前に本文を読み、無関係な記録を保持し、変更後に読み戻す。

IssueをAPI・CLI・MCP等の自動化経由で削除しない。取りやめは理由、重複は重複先の完全URLを本文ファイルでコメントして読み戻し、`gh issue close N --repo dooochi8/minori_v2 --reason "not planned"` と再取得で履歴を残す。完全削除はユーザー本人のUI操作に限る。

旧 `scripts/linear` は認証・通信前に非ゼロで終了する退役入口。Linear MCP、直接API、外部の旧CLIへ迂回しない。上流資料のLinear例も、このGitHub手順へ読み替える。
