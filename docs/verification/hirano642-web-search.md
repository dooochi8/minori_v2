# HIRANO-642 検索のモードと出典

2026-12-30 JST。文章の機能がウェブ検索を使うときの、検索の呼び出し・出典の保存・費用の記録・止め方を作った。最初に使う App は絵本ソムリエ（HIRANO-843 で開けた）、次がチャット（HIRANO-882）。本物の Claude は一度も呼んでいない。決まりの正本は要件 v0.7 の 01 REQ-AI-03、05 の README「検索」、03 の停止の線。

## 検索する機能の足し方

`defineTextFeature` に `search` を書く。書かない機能には、検索の道具も出典も付かない。

| 項目 | 意味 |
|---|---|
| `mode(input)` | 入力から `auto`・`on`・`off` を返す。選ぶ欄の初期値は `DEFAULT_SEARCH_MODE`（自動）。いつも検索する機能は `on` を返す |
| `maxSearches` | 1回の生成で検索する回数の上限。予約の見積もりにも自動で入る |
| `confirmCited(draft, sourceOf)` | 下書きの中の出典の URL を1つ残らず `sourceOf` に通し、見つかった出典の `url` に置き換えた下書きを返す。見つからなければ、その項目を除くか、下書き全体を捨てて `null` を返す |

検索の指示（回数の上限、検索結果にない URL を書かない、検索の言葉に個人の情報を入れない、など。OFF では、最新だと言い切らない）は `searchPromptRules` が依頼文の末尾に自動で付ける。保存した中身は `decodeSearchedOutput` と `readSearchedDraft` で読む。AI が `https:b.example` のような崩れた URL を書いても、返る下書きの URL は保存したものに置き換わる。画面は AI が書いた文字をリンクにしない。

`confirmCited` が `null` を返すと、実行は `missing_citation` で失敗する。確かめられない項目だけを除いて残りを使うか、1つでもあれば全体を失敗にするかは、機能ごとに決める。

保存した中身は `{output, sources}` の形なので、`savedTextDraft` を通して下書きを取り出す。検索する機能の id は `SEARCHED_TEXT_FEATURE_IDS` に足す（足し忘れると `TEXT_FEATURES` が型エラーになる）。下書きの作成、書き出し、サポートの閲覧、品質改善の写しは、サーバーがこの関数か `savedTextDraftSql` で1回だけ読む。`savedTextDraftSql` は `output` を抜き出すだけで、`sources` の形までは調べない。実行結果の取得は、本人にだけ保存した形のまま返し、画面がこの関数で読む。どの画面にも下書きだけが出る。壊れた中身は空として扱い、元の文字を流さない。

絵本ソムリエ（HIRANO-843）で決めたこと：

- 本ごとの照合は `confirmEhonBooks`（`packages/contracts/src/ehon.ts`）、題の読み方は `titleConfirmedByPage`（`ehon-page-title.ts`）。検索が返したページの URL を書いていて、そのページの題を `|`・`/`・前後に空白のある `-` で区切った一片が書名と合う本だけを残す。同じ一片で書名の後に続く言葉は、空白・`：`・`〜`・かっこのどれで続いても、作者・出版社・「絵本」「○○傑作集」などのときだけ認める（続編や別の巻を、その本と間違えないため）。ほかの一片が書名と同じ4文字以上で始まる別の言葉なら、別の本のページとみなす。副題のあるページは、書名に副題まで書いてあれば合う。一覧・まとめ・おすすめ・○選・シリーズ・感想・ぬりえ・セットなどの言葉があるページ、題のないページ、ほかの欄に URL を書いた本は使わない。確かめられるのは書名だけで、作者と出版社は確かめていないと画面に書く。保存するのは除いた後の下書きで、除いた本はどの表にも残らない。迷う題は落とすので、案内の言葉（「絵本一覧」など）が題に入った正しいページも使わない。`のりもの / かお / どうぶつ` のように、ほかの本の名前だけが並ぶ題は見分けられない。
- 利用者が直した下書きの保存と共有では、本のリンクが元の結果にあるものと同じかをサーバーでも確かめる（`textDraftKeepsSources`）。
- 1冊も残らなければ `missing_citation`、AI が0冊と答えたら `empty` で失敗にし、本文は残さない。

## 状態と結果

```mermaid
stateDiagram-v2
    state "受付済み" as accepted
    state "検索なしで書いている" as writing
    state "検索しながら書いている" as searching
    state "完成（出典なし）" as plain
    state "完成（保存した出典つき）" as cited
    state "失敗" as failed

    [*] --> accepted
    accepted --> writing: OFF
    accepted --> searching: 自動・ON
    writing --> plain: 書き終えた
    writing --> failed: 出典の URL を書いた
    searching --> searching: 途中で止まり、続きを頼む（2回まで）
    searching --> plain: 自動で、検索せずに書き終えた
    searching --> cited: 検索して書き終えた
    searching --> failed: 検索できなかった、ON で検索しなかった、保存した結果にない URL を書いた
```

| 起きたこと | 結果 | 失敗のコード |
|---|---|---|
| OFF | 検索の道具を渡さない。検索の部品が返ったら壊れた応答とみなす | — |
| 検索したが、どの回もエラー（回数の超過、混雑など） | 自動でも ON でも失敗 | `temporary_failure` |
| ON なのに一度も検索しない | 失敗 | `missing_citation` |
| 検索して0件 | 検索したことにする。出典は空。出典の URL を書いていれば失敗 | — |
| 下書きの出典が保存した結果にない | 失敗。本文は残さない | `missing_citation` |
| 園の管理者が Claude の設定で検索を無効にしている（400） | 失敗。キーは有効のまま | `forbidden` |

## 送るもの・残すもの

| 項目 | 値 | 理由 |
|---|---|---|
| 道具の版 | `web_search_20250305` | 新しい版は結果を絞るために Claude 側でコードを動かし、データを残さない契約の対象から外れる |
| 場所 | 時間帯 `Asia/Tokyo` だけ | 園の所在地を渡さない |
| 残す出典 | 検索が返した全件の URL・題（300文字まで）・取得時刻・引用した箇所 | 使った結果だけを残すと、使わなかった理由を後から確かめられない |
| 残す場所 | `ai_run_results.content` に `{output, sources}` | 本文と同じ期限・同じ操作で消える。表を足すと、削除・復旧・書き出しの経路が増える |
| 開ける URL | `http`・`https` で、ログイン情報を含まず、2,048文字まで | 画面のリンクにするため |

出力の形を JSON に決めると、Claude は引用した箇所を返さない。そのときの `cited_texts` は空になり、出典は URL の一致だけで確かめる。検索結果は保存先を園ごとの Run に限り、キャッシュを持たない。

## 費用

検索は1,000回で10ドル（1回1.5円、1ドル150円）。検索の結果を読むトークンが、続きを書くたびに入力として加わる。台帳には `web_search` の行を同じ Attempt に足す。失敗した検索は課金されず、`usage` の回数に入らない。

受付で予約する上限の見積もり（出力の上限 2,048 トークンの機能、円）：

| モデル | 検索なし | 1回まで | 2回まで | 3回まで |
|---|---|---|---|---|
| Claude Opus 5.6 | 66.2 | 181.0 | 267.7 | 367.6 |
| Claude Sonnet 5.6 | 33.1 | 91.2 | 135.3 | 186.0 |
| Claude Haiku 5.5 | 1.7 | 23.9 | 36.1 | 49.9 |

見積もりは、続きを2回まで頼む分の出力（`max_tokens` の3回分）と、検索のたびに全体を読み直す分を含む。次の2つでは実費が見積もりを超えうる。超えても、使用量が読めれば精算で実際の額を記録する。

- 1回の検索結果が 20,000 トークンを超えたとき。公式に上限の記載はない。
- 検索が上限の回数を超えて断られ、Claude が書き直しを繰り返したとき。断られるたびに読み直しが増える。減らすために、依頼文に回数の上限を書いている。

Haiku は、途中で止まった分も足した入力の合計が10万トークンを超えたら高い単価で数える。公式は送信ごとに判定するので、続きを頼んだときは多めになる。少なく数えて停止の線を越えるより、多い側に倒した。

## 園の月の停止額

絵本ソムリエはいつも検索するので、停止の線に達したら、画像と同じように新しい受付を断る（2026-12-30 の本人の決定）。対象の正本は `packages/contracts/src/cost-lines.ts` の `COST_STOPPED_SEARCH_FEATURE_IDS`。検索しない文章は止めない。

止まったことは、画像では `cost_stopped`、検索する文章では `search_cost_stopped` で伝える。画面の文は、止める額に達したときも、次の1回で超えるときも正しい言い方にしている。画像だけに当てはまる文を検索する App に出していないかは `tests/cost-stop-copy.test.mjs` が確かめる。

## 試験

| 完了条件 | 試験 |
|---|---|
| OFF で検索の呼び出しが0回 | `apps/api/tests/ai-search-runs.test.mjs`「OFF では検索の道具を渡さず…」、`tests/text-run.test.mjs`「OFF では検索を頼まず…」 |
| ON で検索に失敗したら、画面に失敗を出す | `ai-search-runs.test.mjs`「ON で検索できなければ…」 |
| 表示する出典が、保存した検索結果と一致する | `ai-search-runs.test.mjs`「ON では検索した URL…」、`tests/web-search.test.mjs` のランダムな組の試験 |
| 権限・利用枠・一時停止・停止の線を越えない | `ai-search-runs.test.mjs`「ON でも…」、`apps/api/tests/cost-lines.test.mjs`「いつも検索する絵本ソムリエは…」 |
| 検索の費用を同じ Attempt に記録する | `ai-search-runs.test.mjs`、`tests/claude-cost.test.mjs` |
| 園をまたいで結果を使い回さない | `ai-search-runs.test.mjs`「2つの園が同じ入力で…」 |

`ai-search-runs.test.mjs` は、受付・実行・D1・Run の取得・応答の解析・表示の状態の判定を本物のコードで通し、Claude の応答だけを公式文書の形で返す。絵本ソムリエの照合・保存・共有・書き出しは `apps/api/tests/ehon-runs.test.mjs`、画面は検証シナリオ `ai-ehon-generate` で確かめる。

## 公式の仕様との照合

2026-12-29 に [Web search tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool)、[Stop reasons](https://platform.claude.com/docs/en/build-with-claude/handling-stop-reasons)、[Structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)、[Pricing](https://platform.claude.com/docs/en/about-claude/pricing) を読んだ。

## 残っていること

- 実際の応答が上の分類と合うか、検索1回のトークン数、かかる時間、出力の形を決めたまま続きを頼めるか（公式文書に組み合わせの説明がない）は、費用の見積もりと本人の OK のあとに確かめる。受付直後の実行は30秒で打ち切られる（[HIRANO-813](hirano813-claude-text-adapter.md)）。
- 検索の言葉は、Anthropic の先の検索の事業者にも渡る見込み。利用者への説明に書き足すかは決まっていない（HIRANO-642 のコメント）。
