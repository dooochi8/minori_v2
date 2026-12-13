---
name: babysit
description: 依頼されたPRのCI・レビュー・競合を確認し、マージ可能な状態まで進める。PRの継続対応を頼まれた時に使う。
---

# babysit

[実行対応](../poteto-mode/references/runtime.md) を先に読む。このセッションで読んでいれば再読不要。
続いて [上流の手順](UPSTREAM-SKILL.md) を読み、依頼に該当する参照だけを開いて実行する。上流のツール・モデル・専用agent・保存先は実行対応へ読み替える。成果と検証の証拠を日本語で報告する。

minori_v2 では、`CI result` が `full-ci` ラベルを求めて失敗しているだけなら、コードを直さず PR に `full-ci` ラベルを付ける（[GitHub手順のCI](../../../docs/github.md#ci)）。

[上流記録](UPSTREAM.md)
