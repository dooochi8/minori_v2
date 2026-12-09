# Triage labels

engineering スキルが使う役割と、Linear（チーム `hirano`）のラベルの対応表。スキルが役割を指したら（例：「AFK で着手できるラベルを付ける」）、右の列のラベルを使う。

## 分類

| スキルの役割 | Linear のラベル | 意味 |
| --- | --- | --- |
| `bug` | `Bug` | 壊れている |
| `enhancement` | `Feature`（既存機能の改善は `Improvement`） | 新しい機能や改善 |

## 状態

| スキルの役割 | Linear のラベル | 意味 |
| --- | --- | --- |
| `needs-triage` | `needs-triage` | 本人の評価待ち |
| `needs-info` | `needs-info` | 起票者からの追加情報待ち |
| `ready-for-agent` | `ready-for-agent` | 仕様が固まり、エージェントが着手できる |
| `ready-for-human` | `ready-for-human` | 人が実装する |
| `wontfix` | `wontfix` | 対応しない |

## 注意

- 状態の5ラベルと `wayfinder:*` ラベルは、2026-12-09 時点で Linear にまだ無い。Linear のラベルはチーム単位なので、最初に必要になったとき、本人の承認を得てからチーム `hirano` に作る。承認なしに作らない。
- 既存の `Bug` / `Feature` / `Improvement` と重なるラベルを新しく作らない。
- ラベルは Linear の状態（Todo、In Progress など）とは別物。`ready-for-agent` は着手可能という印で、夜間の自動実装が使う `inner:*` ラベルの代わりにはならない。
