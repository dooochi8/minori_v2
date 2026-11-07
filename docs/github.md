# GitHub Issueと共有Project

2026-10-28 JSTに開発運用をGitHubへ移行。移行管理は [#207](https://github.com/dooochi8/minori_v2/issues/207)。開発の目的・優先順位・完了条件は [minori_v2 Issues](https://github.com/dooochi8/minori_v2/issues)、進捗は private の [共有Project #3](https://github.com/users/dooochi8/projects/3)、仕様・設計・検証手順はdocs、差分・レビューはPRで管理する。個人の日常タスクは Notion を正本とする。個人の日記、個人の調査メモ、仕事のタスクの置き場と、既存記録の扱いは [リポジトリルール](../AGENTS.md#sources-of-truth) を参照する。

実行の正本は [github-workflow](../.agents/skills/github-workflow/SKILL.md)。既存認証のnative `gh` を使い、すべてのIssue/PR操作で `--repo dooochi8/minori_v2` を明示する。wrapperや新APIは追加しない。本文はUTF-8ファイルへ書き `--body-file` で渡す。

```bash
gh issue list --repo dooochi8/minori_v2 --state all --limit 1000
gh issue view 207 --repo dooochi8/minori_v2 --comments
gh issue create --repo dooochi8/minori_v2 --title "成果" --body-file /tmp/minori-issue.md
gh issue comment 207 --repo dooochi8/minori_v2 --body-file /tmp/minori-result.md
gh issue view 207 --repo dooochi8/minori_v2 --comments
```

実装前は同成果の既存Issueを調べ、見つかれば再利用する。上限や権限エラーで取得できない情報を「なし」にしない。相談・説明・読み取りレビューだけなら起票しない。作成したIssueは返った番号・URL・本文を再取得して確認する。更新・コメント・closeも読取→書込→同対象の読み戻しを行う。結果不明時は現在値を調べ、反映済み操作を盲目的に再実行しない。

## 共有Projectへの割り当てと状態

共有Projectは `life`、`dooochi-blog`、`minori_v2` 共通。3repoすべての新規開発Issueは GitHub UI の Projects 欄からProject #3へ追加する。作成後にProjectを開き直し、同じIssueのURLとStatusを確認する。既存Issueも変更前に所属とStatusを確認する。現在のgh認証はproject scopeがないため、UI操作で更新・確認する。tokenのscope追加、Actionsによる同期、有料アプリは要求・導入しない。

| Project Status | 意味 |
|---|---|
| Todo | 未着手 |
| In Progress | 着手済み |
| In Review | 人の受入確認待ち、または必要な検証が未達 |
| Done | 完了条件と必要な実環境確認を満たした |

Project Status と Issue の `open` / `closed` は別に管理する。受入未達はopenを保ち、PRには `Refs #N` を記載する。PRマージだけでDoneやcloseにしない。完了時は検証結果・未確認事項・成果物をコメントして読み戻し、Project DoneをUIで確認してからIssueをcompletedでcloseし、同じIssueを再取得する。UIへアクセスできなければ未割当・未確認を明示する。

## 履歴と安全境界

- 旧HIRANO番号は [移行対応表](github-issue-map.json) でGitHub Issueへ解決する。対応表は移行先の識別子であり、現時点の状態を保証しない。
- v0.7の総覧に残った現役のLinear必須規則はGitHub運用へ更新し、同版のSHA256SUMSを更新した。要件そのものや過去の検証結果は変更していない。
- `docs/requirements/v0.6/`、過去のHIRANO検証証跡、vendor原文・manifest・hash・licenseは履歴として維持する。再開時は移行先Issueを読む。
- `scripts/linear` はAPIキーの有無や旧引数によらず、認証・通信前に終了64で拒否する。直接APIやLinear MCPへ迂回しない。
- Issueの自動削除は禁止。取りやめは理由を、重複は重複先URLをコメントして確認し、`gh issue close N --repo dooochi8/minori_v2 --reason "not planned"` の後に読み戻す。
- GitHub Free・追加予算0、PR経由、main直接push禁止を維持する。既存のmerge・deploy・実費利用の承認条件は変更しない。秘密情報はコミットしない。

## ローカル検査

```bash
bash scripts/test-linear-cli.sh
bash scripts/test-linear-api.sh
bash scripts/sync-skills.sh --check
python3 -B scripts/check_pstack.py
node --test tests/skills.test.mjs tests/pstack.test.mjs tests/github-workflow.test.mjs
pnpm verify
```

旧API試験は退役拒否の検査に置き換えた。これらのoffline検査は実GitHubのIssue作成・Project更新・権限の動作確認を代替しない。
