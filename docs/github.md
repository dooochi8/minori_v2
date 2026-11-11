# PR・CI・レビュー・マージ

PR、CI、レビュー（Thermos を含む）、マージは GitHub `dooochi8/minori_v2` です。実装イシューの正本は Linear です。手順は [Linear](linear.md)、方針は [リポジトリルール](../AGENTS.md#sources-of-truth)。

実行手順の入口は [github-workflow](../.agents/skills/github-workflow/SKILL.md)。既存認証の native `gh` を使い、Issue/PR操作では `--repo dooochi8/minori_v2` を明示します。本文は UTF-8 ファイルへ書き `--body-file` で渡します。新しい wrapper や API は追加しません。

個人の日常タスクと仕事のタスクは Notion を正本とします。日記、調査メモ、アカウントの分離と既存記録の扱いはリポジトリルールを参照します。ブログ記事制作の Issue はこのリポジトリの対象外です。`life` リポジトリは対象外です。

共有 GitHub Project #3（https://github.com/users/dooochi8/projects/3）は実装進捗の正本にしない。新規の実装イシューを Project #3 に追加しない。`life`、`dooochi-blog`、`minori_v2` の新規開発 Issue を、この Project の進捗として扱いません。

```bash
gh pr list --repo dooochi8/minori_v2 --state open --limit 50
gh pr view 213 --repo dooochi8/minori_v2 --comments
gh pr create --repo dooochi8/minori_v2 --title "成果" --body-file /tmp/minori-pr.md
gh pr diff 213 --repo dooochi8/minori_v2
gh issue view 207 --repo dooochi8/minori_v2 --comments
```

上の一覧にある issue view は、2026-10-28 の移行管理記録（#207）を読む例です。新規の実装 GitHub Issue は作らない。issue create は使わない。

PR本文には対応する Linear イシュー ID（例 `HIRANO-123`）を書きます。既存の GitHub Issue に触れるときは、受入完了まで `Refs #N` とし、`Closes` / `Fixes` / `Resolves` を使いません。マージだけで Linear の Done や既存 GitHub Issue の close にしません。

書込の前に対象を読み、書いたあと同じ対象を読み戻します。結果が不明なら現在値を調べ、反映済みの操作を盲目的に再試行しない。上限や権限エラーで取得できない情報を「なし」にしません。

## 履歴と安全境界

- 2026-10-28 JST に、実装イシューの追跡を GitHub Issues と共有 GitHub Project #3 に移した。移行管理は [#207](https://github.com/dooochi8/minori_v2/issues/207)。2026-11-10 の決定で、実装イシューの正本は Linear に戻した。#207 の記録は履歴として残す。
- 旧HIRANO番号の当時の GitHub 移行先は [移行対応表](github-issue-map.json)。対応表は移行先の識別子であり、現時点の状態を保証しない。
- 2026-10-28 に v0.7 総覧の追跡文を GitHub 運用へ更新し、同版の SHA256SUMS を更新した。2026-11-10 にその文を Linear へ戻し、SHA256SUMS を再計算した。要件そのものと過去の検証結果は変更していない。
- `docs/requirements/v0.6/`、過去のHIRANO検証証跡、vendor原文・manifest・hash・licenseは履歴として維持する。
- `scripts/linear` は認証・通信前に終了64で拒否する。実装イシューの読み書きは [Linear手順](linear.md) の Linear MCP または Linear 公式の手順を使う。ラッパは復活させない。
- 既存の GitHub Issue を API・CLI・スクリプト・MCP等の自動化経由で削除しない。追跡先の変更を理由に close しない。本人が既存 Issue の取りやめを明示したときだけ、理由をコメントして読み戻し、`gh issue close N --repo dooochi8/minori_v2 --reason "not planned"` のあと読み戻す。完全削除はユーザー本人が GitHub UI で行う。
- GitHub Free・追加予算0、PR経由、main直接push禁止を維持する。既存のmerge・deploy・実費利用の承認条件は変更しない。秘密情報はコミットしない。tokenのscope追加、ActionsによるProject同期、有料アプリは要求・導入しない。

## ローカル検査

```bash
bash scripts/test-linear-cli.sh
bash scripts/test-linear-api.sh
bash scripts/sync-skills.sh --check
python3 -B scripts/check_pstack.py
node --test tests/skills.test.mjs tests/pstack.test.mjs tests/github-workflow.test.mjs
pnpm verify
```

`scripts/test-linear-*.sh` は、退役ラッパが通信前に拒否することを見る offline 検査です。実 Linear のイシュー作成や、実 GitHub の PR 作成の確認にはなりません。
