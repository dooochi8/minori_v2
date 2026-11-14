# ECCの採用範囲

minori_v2には、dev-baseで日本語化・整理した [ECC](https://github.com/affaan-m/ECC) の開発手法を取り込んでいる。既存の要件・Phase 0判定・追跡方針を優先し、開発用エージェントの設定とスキルだけを対象にする。

- 確認日: 2026-09-27 JST / Issue: HIRANO-413
- 導入元: `dooochi8/dev-base` commit `5d48e37aa86181ea0014724be152441e4937a823`（[PR #3](https://github.com/dooochi8/dev-base/pull/3)）
- ECC commit: `e482e579415fde18357cafce70f177ae19fd7f03`
- MIT / Copyright (c) 2026 Affaan Mustafa。文書の [LICENSE](third-party/ecc/LICENSE) と各移植スキルのLICENSEを保持。

| ECCの要素 | minori_v2の対応 | 調整 |
|---|---|---|
| `skills/search-first/SKILL.md` | [search-first](../.agents/skills/search-first/SKILL.md) | 既存実装を先に調べ、必要時に一次資料で依存・連携候補を比較 |
| `skills/security-review/SKILL.md`, `rules/common/security.md` | [security-review](../.agents/skills/security-review/SKILL.md) | 差分と信頼境界を確認。特定の認証方式を強制せず、既存の園分離・権限・セッション設計に沿って拒否ケースを確認 |
| `skills/verification-loop/SKILL.md` | [verify](../.agents/skills/verify/SKILL.md)へ統合 | ビルド・型・lint・テスト・セキュリティ・差分の該当項目を確認。既存CIの必須チェックは維持 |
| `skills/strategic-compact/SKILL.md` | [長い作業の再開](codex.md#長い作業の再開) | 中断前に事実を記録し再開時に照合。自動メモリ更新・強制圧縮は行わない |
| `.codex/config.toml` | [プロジェクト設定](../.codex/config.toml) | 開発用GPT-6 Astraの5段階（low / medium / high / xhigh / max）、既定はxhigh。製品アプリのLLM設定とは別 |
| `rules/common/testing.md` | 既存の `tdd` / `debug` を継続 | 振る舞い中心の検証を維持。一律80%・全変更でのE2E・強制委譲は追加しない |

既存19スキルに2スキルを追加した計21本。正本は `.agents/skills/`、Claude側は相対リンクとし、dev-baseのトップレベル配置や同期スクリプトで上書きしない。現在は実装イシューを [Linear手順](linear.md)、PR・CI・レビュー・マージを `github-workflow` が扱う。旧 `scripts/linear` は退役したままです。

## 導入していないもの

ECCプラグイン全体、MCP、hooks、通知、権限変更、会話・操作履歴の収集、自動学習、全言語向けスキルは含まない。新規プロジェクトを作る `project-start` もこの既存アプリには追加しない。

## 更新と検証

上流・dev-baseの対象commitとの差分を読み、minori_v2固有の運用を保持して正本へ反映する。出典を更新し、`bash scripts/sync-skills.sh`、`bash scripts/sync-skills.sh --check`、`node --test tests/skills.test.mjs` と変更に必要な既存チェックを実行する。

設定の有効化にはプロジェクトの信頼状態と、アプリ・CLI側の明示選択を確認する。配置試験・設定の解析は、全スキルの実モデルによる自動発動や性能改善を証明するものではない。
