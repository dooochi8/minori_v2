---
name: thermos
description: 2種類のthermo-nuclearレビューを並行に行い、指摘を統合する。thermos、二重レビュー、バグ・セキュリティと保守性をまとめた監査を依頼された時に使う。
---

# thermos

[実行対応](../poteto-mode/references/runtime.md) を先に読む。このセッションで読んでいれば再読不要。
続いて [上流の手順](UPSTREAM-SKILL.md) を読み、依頼に該当する参照だけを開いて実行する。上流のツール・モデル・専用agent・保存先は実行対応へ読み替える。成果と検証の証拠を日本語で報告する。

上流の `pstack:thermo-nuclear-review-subagent` と `pstack:thermo-nuclear-code-quality-review-subagent` は専用agentとして登録していない。[thermo-nuclear-review用](../poteto-mode/references/plugin-agents/thermo-nuclear-review-subagent.md) と [code-quality用](../poteto-mode/references/plugin-agents/thermo-nuclear-code-quality-review-subagent.md) の本文を、利用可能な通常エージェントへ担当範囲と一緒に渡す。並行起動できない環境では順に実行し、独立性の限界を報告する。指摘の採否と修正は `github-workflow` のレビュー対応に従う。

[上流記録](UPSTREAM.md)
