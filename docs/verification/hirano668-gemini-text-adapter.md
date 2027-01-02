# HIRANO-668 Gemini テキスト Adapter（2027-01-02 に削除）

文章の機能は、園の Claude のキーで動かす（2026-12-27 本人決定、CR-027）。配線しないまま残していた Gemini のテキスト Adapter（`createGeminiTextAdapter`）と専用の試験は、HIRANO-827 で消した。

- 今の文章の契約：[HIRANO-813](hirano813-claude-text-adapter.md)
- 画像の Gemini の契約と、Google の失敗の分類：[HIRANO-475](hirano475-adapter-contract.md)。分類の試験は `tests/gemini-image-adapter.test.mjs` へ移した
- 作ったときのコード・契約・試験：[PR #355](https://github.com/dooochi8/minori_v2/pull/355)

## HIRANO-610 で確かめること（画像の Gemini に残る点）

429 は分単位の制限も日次の割当切れも同じ状態で返る。今はすべて一時失敗（`temporary_failure`）にしている。割当切れを `quota_exhausted` に分けるかは、実応答の本文を確かめてから決める。
