---
name: statechart
description: TLA+モデル（TLC）またはLean 4の証明を検査し、Mermaidで描く。TLA+では規則を破る状態への最短経路を、Lean 4では補題のつながり・証明木・欠落・失敗した手順・native code・独自公理を平易な言葉で報告する。/statechart で使う。
---

# statechart

[実行対応](../poteto-mode/references/runtime.md) を先に読む。このセッションで読んでいれば再読不要。
続いて [上流の手順](UPSTREAM-SKILL.md) を読み、依頼に該当する参照だけを開いて実行する。上流のツール・モデル・専用agent・保存先は実行対応へ読み替える。成果と検証の証拠を日本語で報告する。

補助スクリプトはbunとJava（TLC）が必要。未導入なら導入済みとして扱わず、実行できなかった範囲を報告する。画面・フローの状態図を実装と照合する既存の手順は `user-statechart`。

[上流記録](UPSTREAM.md)
