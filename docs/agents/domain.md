# Domain docs

engineering スキル（`/mattpocock-skills:grill-with-docs`、`/mattpocock-skills:improve-codebase-architecture`、`/mattpocock-skills:domain-modeling` など）が、このリポジトリの用語と設計判断をどう読むかを書く。構成は single-context（用語集はルートに1つ）。

## 調べる前に読むもの

- **`GLOSSARY.md`**（ルート）：用語集。
- **`docs/adr/`**：Matt Pocock skills が記録する ADR の置き場。
- **`docs/requirements/v0.7/02-architecture-decisions/`**：既存の設計判断（ADR-050〜053）。作業する領域に触れるものは、`docs/adr/` と同じように読む。

ファイルが無くても黙って進める。無いことを指摘したり、先回りして作ったりしない。`/mattpocock-skills:domain-modeling` が、用語や判断が実際に決まったときに作る。

## 用語集の言葉を使う

イシューのタイトル、設計の提案、仮説、テスト名などでドメインの概念を名指すときは、`GLOSSARY.md` の定義どおりの言葉を使う。用語集が避けている言い換えに流れない。

必要な概念が用語集に無いときは、プロジェクトで使わない言葉を作っていないか見直すか、本当の欠けとして `/mattpocock-skills:domain-modeling` に回す。

## ADR とのずれを示す

出力が既存の ADR（`docs/adr/` と `docs/requirements/v0.7/02-architecture-decisions/` の両方）と食い違うときは、黙って上書きせず明示する。

> _ADR-050（iOS の認証）と食い違うが、…の理由で見直す価値がある_
