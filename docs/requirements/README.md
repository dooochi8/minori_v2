# Requirements

minori v2の現行要件基準点は [`v0.7/`](./v0.7/README.md) です。`v0.6/` は2026-09-21時点の不変基準点として残します。

## Source and integrity

- Source chat: `2026/09/14_minori_v2_要件定義`
- v0.6 imported: 2026-09-21 JST
- v0.7 revised: 2026-10-09 JST（CR-001〜CR-004。判断17件は仮決定）。2026-10-10 JSTに判断3件を追加。2026-10-16 JSTに unlimited（chat）を直近対象から外した（HIRANO-477）。2026-12-29 JSTに、最初のリリースを unlimited を含む15機能にした（HIRANO-837。決定は2026-12-28、HIRANO-835）
- Source ZIP SHA-256: `6896380ef8e3cb597591756948f360adbcea75b0ae4d14127d8409b711b86a89`
- v0.6 validation: 81 decisions, 51 requirements, 158 local links, 27 OpenAPI operations
- v0.7 validation（GitHub運用移行前の基準点）: 81 decisions, 33 provisional decisions, 51 requirements, 193 local links, 43 OpenAPI operations, 13 JSON Schema components, 360 local OpenAPI refs
- `v0.6/SHA256SUMS.txt` の22ファイル（ディレクトリは自身を含め23ファイル）は取り込み前に一致確認済み
- `v0.7/SHA256SUMS.txt` はv0.6と同じ形式で、自身を除く22ファイルを再計算した（ディレクトリは23ファイル）。版のファイルを変えたら、手で直さず `node scripts/requirements-checksums.mjs --write docs/requirements/v0.7` のように版を指定して作り直す。`SHA256SUMS.txt` を持つすべての版の一致を `tests/requirements-checksums.test.mjs`（`pnpm verify`）が検査する。数えるのは git が無視しないファイルだけ

`v0.6/` は過去時点の記述を直接書き換えません。`v0.7/` が現行の要件基準点です。要件を変更する場合は Linear イシュー、ADR、受入試験、変更理由を同時に更新し、次の版として保存します。

## Current interpretation

v0.6作成時にはリポジトリとIssueが未作成だったため、一部に「GitHub Issue」「repo未作成」と記載されています。現在は次を正とします。

- リポジトリ: `dooochi8/minori_v2`
- 開発管理: Linear プロジェクト [minori_v2](https://linear.app/dooochi/project/minori-v2-30a272d6c662)（手順は [linear.md](../linear.md)）
- PR・CI・レビュー・マージ: [GitHub手順](../github.md) と `github-workflow`
- 旧HIRANO番号: [移行対応表](../github-issue-map.json) は2026-10-28時点の GitHub Issue への対応。現在の実装イシューの正本ではない

## Open items

- Q67の退会後共有成果物保持とApple削除要件の整合は未解決
- Dify資産は未取得
- Phase 0のPoC・受入試験は全件未実施
- 技術スタックは候補であり、Phase 0合格後に正式採用する
