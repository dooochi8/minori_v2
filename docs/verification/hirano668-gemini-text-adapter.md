# HIRANO-668 Gemini テキスト Adapter（2027-01-02 に削除）

文章の機能は、園の Claude のキーで動かす（本人決定 D-27-4、CR-027）。配線しないまま残していた Gemini のテキスト Adapter（`createGeminiTextAdapter`）と専用の試験は、HIRANO-827 で消した。

- 今の文章の契約：[HIRANO-813](hirano813-claude-text-adapter.md)
- 画像の Gemini の契約と、Google の失敗の分類：[HIRANO-475](hirano475-adapter-contract.md)。分類の試験は `tests/gemini-image-adapter.test.mjs` へ移した
- 作ったときのコード・契約・試験：[PR #355](https://github.com/dooochi8/minori_v2/pull/355)
