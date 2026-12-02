---
name: create-formal-verification-skill
description: 不具合の損失が大きく試験が届きにくい箇所を選び、適した形式検証ツールで検証するプロジェクト固有スキルを作る。競合・再試行・状態機械・パーサに試験以上の保証が必要な時に使う。
---

# create-formal-verification-skill

[実行対応](../poteto-mode/references/runtime.md) を先に読む。このセッションで読んでいれば再読不要。
続いて [上流の手順](UPSTREAM-SKILL.md) を読み、依頼に該当する参照だけを開いて実行する。上流のツール・モデル・専用agent・保存先は実行対応へ読み替える。成果と検証の証拠を日本語で報告する。

作成するプロジェクト固有スキルは `.agents/skills/<name>/` に置き、`bash scripts/sync-skills.sh` でClaude側のリンクを作る。検証ツールの導入は `search-first` で確認し、依存追加は依頼範囲に含まれる時だけ行う。

[上流記録](UPSTREAM.md)
