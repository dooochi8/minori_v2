# 指摘の台帳

レビュー（thermos の自己レビュー、Opus のサブエージェント、PR に付く Thermos、人間）で受けた指摘と、エージェントが繰り返したミスを1件1行で記録する。同じ分類キーが2回目になった時点で `mistake-to-rule`（[スキル](../../.agents/skills/mistake-to-rule/SKILL.md)）を起動し、型・lint・`harness.config.json` のルール・試験へ変える。2回目の判定を人の記憶に頼らないための台帳で、形式と2回目の扱いは `scripts/mistakes-check.mjs` が検査する（`tests/mistakes-check.test.mjs` 経由で `pnpm verify` に含まれる）。

## 書き方

- 指摘を直したら、同じ PR で「台帳」の表の末尾に1行足す。足したら、コミットの前に `node scripts/mistakes-check.mjs` で確かめる（push 前の検査でも走る）。表の外に書いた行は検査が失敗させる。日付の古い順に並べる。日付は JST。
- 出典: PR（`#252`、別リポジトリは `dooochi8/dev-base#12`）か Linear イシュー（`HIRANO-521`）のどちらか1つだけを書く。誰のレビューかは指摘の欄に書く。
- 分類キー: 該当する `harness.config.json` のルールがあれば、そのルール ID（例 `raw-timer`、`request-body-presence`）を使う。ルールがまだない誤りだけ、短い英語のキー（小文字英数字とハイフン）を新しく付け、ルール化したらそのルール ID と同じ名前にそろえる。同じ誤りには同じキーを使う。迷ったら既存の行のキーを探す。
- 指摘: 何が誤りかを1文で。`|` は使わない。
- 状態:
  - `記録`: 初回。まだルールにしない。
  - `ルール化待ち HIRANO-N`: `mistake-to-rule` を起動し、ルール化のイシューを起票した。イシューがなくルール化する PR が決まっているときは `ルール化待ち #N`。
  - `ルール化 HIRANO-N`: ルールにした（初回でもすぐルールにした場合を含む）。イシューのない PR でルールにしたときは `ルール化 #N`。書く前に、その行の誤りを悪例にして検査が落ちることを確かめる（#383・#385・#490 で、検査が捕まえない誤りまで止めたと3回書いた）。
  - `一回限り`: 判断ミスなど、機械化しない初回の指摘。
  - `文章のみ: 理由`: 判断が要り機械化できないので、AGENTS.md かスキルの文章で扱う。理由を書く。スキルでの置き場と消し方は、下の「スキルに書くとき」に従う。同じ分類キーで続けて使えるのは2回まで（そのキーの最後の `ルール化待ち`・`ルール化` の行より後で数える）。3回目は文章で防げていない証拠なので、検査が失敗する。`mistake-to-rule` で機械化し、`ルール化待ち` か `ルール化` にする。

検査が失敗するのは次のとき。

- 同じ分類キーが2行以上あり、そのキーの最後の行が `ルール化待ち`・`ルール化`・`文章のみ` のどれでもない。`記録` のまま2回目を書くことはできない。
- 同じ分類キーの `文章のみ` が、そのキーの最後の `ルール化待ち`・`ルール化` の行より後に3行以上ある。
- 新しい分類キーが、既存のキーと先頭の語（最初の `-` より前）を共有する（例 `vacuous-assertion` の後の `vacuous-regression-test`）。同じ誤りなら既存のキーを使う。別の誤りなら、`harness.config.json` の `mistakeKeyAliases` に、後から現れたキーを名前、別キーにする理由を値として書く。系統は先頭の語だけで見るので、先頭の語が違う同じ誤り（例 `hollow-test`）は検査では捕まらない。新しいキーを付ける前に既存のキーを探す。
- 2026-12-15 以降の `vacuous-test`（守っている振る舞いを消しても通る試験）の行の指摘に、「修正前に失敗・修正後に通過を確認」がない。状態によらず求める。直した試験が、直す前のコードで失敗し、直した後に通ることを実行して確かめてから書く。検査が見るのは記載の有無だけで、確かめたかどうかは見ない。

### スキルに書くとき

- 置き場: そのミスが起きる作業で読むスキルの「minori_v2 で繰り返したミス」の節（drive シナリオの書き方は [runtime.md](../../.agents/skills/verify/references/runtime.md) の Drive の節）に、根拠の PR 番号つきで置く。
- 印: `機械化: HIRANO-N` は、そのイシューの検査が入ったら見直す印。
- 消し方: 検査が止める範囲の文だけを消し、検査が見ない範囲は残す。

## 台帳

| 日付 | 出典 | 分類キー | 指摘 | 状態 |
|---|---|---|---|---|
| 2026-11-18 | #246 | code-comment | baseline を件数で比べているため、残したコメントを消して別のコメントを書いても通る（Codex レビュー） | ルール化 HIRANO-524 |
| 2026-11-19 | HIRANO-521 | request-body-presence | 本文なしの POST を `request.body === null` で判定し、Worker では空のストリームが渡るため 400 になる。同じ書き方が3つの router にあった | ルール化 HIRANO-526 |
| 2026-12-13 | #270 | checker-skips-unparsed-lines | 台帳の検査が表の後ろの節、文章を挟んだ後ろの行、先頭の縦線を省いた行を読み飛ばし、2回目を `記録` のまま書けた（Opus と Codex のレビュー） | 記録 |
| 2026-12-13 | #270 | unanchored-pattern | 出典の正規表現が全体一致でなく、前後に別の文字があっても通った（Opus のレビュー） | 記録 |
| 2026-12-13 | #270 | date-shape-only | 日付を形だけで確かめ、実在しない日（2026-13-45）が通った（Opus のレビュー） | 記録 |
| 2026-12-13 | #270 | retired-tool-in-docs | 解約済みの Codex を現行のレビューの出どころとして文書に書いた（Opus のレビュー） | 記録 |
| 2026-12-13 | #365 | missing-symmetric-guard | 運営者の自分の申請を承認では拒否したが、却下では拒否していなかった（Opus のレビューと追加試験） | 記録 |
| 2026-12-13 | #365 | loose-email-shape | 連絡先メールの正規表現が空のドメインラベル（example..com）を通した（Codex のレビュー） | 記録 |
| 2026-12-14 | HIRANO-680 | session-failure-as-signed-out | 招待画面が user の有無だけで分岐し、Session の確認失敗・後片付け失敗・同意待ちでも未ログイン向けの案内を出した。HIRANO-674 と同種（samwise のレビュー） | ルール化 HIRANO-680 |
| 2026-12-14 | HIRANO-680 | vacuous-test | 見出しを確かめる正規表現が PhraseText の出力に一致せず、試験は本文の別の文言だけで通っていた（Opus のレビュー） | 記録 |
| 2026-12-14 | HIRANO-680 | heuristic-guard-over-type | 未ログイン画面を出す条件を型で強制せず、名前と分岐の推論だけで守ったため、早期 return の後ろの画面を見逃した（thermos のレビュー） | 記録 |
| 2026-12-14 | HIRANO-686 | ambient-env-default | test-floor の run() が引数の既定値で GITHUB_OUTPUT を読み、CI では「書き先がない」試験が通らず、check ジョブの出力ファイルも汚す形だった（Opus のレビュー） | 記録 |
| 2026-12-14 | HIRANO-686 | mode-flag-scatter | shard の有無を run() の3か所で同じフラグとして分岐し、未読・skip の判定も judge から写していた（thermos のレビュー） | 記録 |
| 2026-12-14 | HIRANO-681 | guard-misses-equivalent-forms | ソース文字列の検査が assert.match と文字列の apps/client/app だけを見て、includes での判定、path.join の分割、別ファイルの helper 経由の読み込みを数えなかった（Opus のレビュー） | 記録 |
| 2026-12-14 | HIRANO-681 | docs-contradicts-check | 文書は CSS を数えないと書いたが、readdir で CSS に絞った読み込みを数えて許可リストに入れていた（Opus のレビュー） | 記録 |
| 2026-12-14 | HIRANO-681 | guard-misses-equivalent-forms | ソース文字列の検査が、別名で import した assert・t.assert、オブジェクトに入れたソース、ローカルの helper に渡したソース、CSS を除く否定のフィルタを数えなかった（thermos のレビュー） | 文章のみ: 構文木での値の追跡は近似で、書き方を網羅する機械化はできない。数えない書き方は docs/verification.md に書いた |
| 2026-12-14 | HIRANO-681 | docs-contradicts-check | 文書は検査関数に渡した結果を数えないと書いたが、読み込みと検査をまとめた helper を読み込み関数として数えた（thermos のレビュー） | ルール化 HIRANO-681 |
| 2026-12-14 | HIRANO-681 | docs-contradicts-check | 引数から付いた印が helper の中の変数に残り、ソースにも使う変換 helper の戻り値をすべてソースとして数えた（Opus の最終レビュー） | ルール化 HIRANO-681 |
| 2026-12-14 | #373 | copy-change-missed-references | 画面の文言を変えたとき、旧文言を待つ drive シナリオ4本（.agents/skills/verify/scenarios）と検証手順の説明を検索から漏らした（Opus のレビュー） | 記録 |
| 2026-12-14 | #373 | split-domain-term | 同じ revision を下書きエディタでは新しい語（稿）、版の操作欄では既存の「改訂」と呼び分けた（Opus のレビュー） | 一回限り |
| 2026-12-14 | #375 | conflated-state-kinds | 受付不明の文言を1つの kind に付けたが、その kind は受付済みの精算待ちも含み、受付済みの run にも「受付されたか分からない」と出た（Opus と thermos のレビュー） | 記録 |
| 2026-12-14 | #375 | stale-intent-flag | 通知へのフォーカス移動の目印を依頼の開始で立て、表示が変わらずに終わる経路（送信前の拒否・利用枠超過）で戻していなかった（Opus と thermos のレビュー） | 記録 |
| 2026-12-14 | #375 | copy-assumes-context | 「入力はそのまま残っています」を、URL から失敗した run を開き直して入力が空の場合にも出した（Opus のレビュー） | 記録 |
| 2026-12-14 | #375 | docs-claims-unverified-behavior | 検証レシピに「見出しへフォーカスが移る」と書いたが、シナリオはフォーカスも操作ボタンの位置も確かめていなかった（Opus と thermos のレビュー） | 記録 |
| 2026-12-14 | #375 | copy-assumes-context | 失敗した run の精算が未確定（reconciliation_pending）でも「もう一度生成してください」と案内したが、API はその run を親にした再生成を拒否する（Codex のレビュー） | 文章のみ: 文言が成り立つ状態かは判断が要り機械化できない。通知の文言は観測の kind ごとの関数にまとめ、状態ごとの試験で確かめる |
| 2026-12-14 | #370 | vacuous-test | content-length 超過の試験が本文を無限に返すため、事前判定を消しても読み取り側の上限で同じ取り消しが起き、試験が通った（Opus のレビュー。vacuous-test の2回目だが、記録時は分類キーが vacuous-regression-test に分かれていて mistake-to-rule が起動しなかった） | 記録 |
| 2026-12-14 | #370 | json-type-assertion | 書き換えた行で、読み取った JSON を `as { code?: unknown }` で object と決めつけていた（thermos と Opus のレビュー） | 記録 |
| 2026-12-14 | #370 | presence-not-count-scan | getReader の検査がファイル単位の有無だけを見ており、例外のファイルに2つ目の読み取りを足しても通った（thermos と Opus のレビュー） | 記録 |
| 2026-12-14 | #376 | copy-assumes-context | 公開前でも生成ボタンの説明が「確認後に実行できます」のままで、ボタンへ直接移動した人に事実と違う説明になった（Opus のレビュー） | 文章のみ: 文言が成り立つ状態かは判断が要り機械化できない。説明は availability ごとの関数にまとめ、状態ごとの試験で確かめる（#382 で copy.ts の imageAvailabilityNotice に移した） |
| 2026-12-14 | #376 | conflated-state-kinds | 再確認中を確認中と同じ loading にまとめたため、再確認を押すと案内とボタンが消えてフォーカスが先頭へ飛んだ（Opus のレビュー） | 文章のみ: どの状態を分けるかは画面の意味の判断が要り機械化できない。retrying を型に分け、drive シナリオでフォーカスが残ることを確かめる |
| 2026-12-14 | #376 | unmeasured-layout-state | 取得失敗の帯の高さを測らず、320x640 で最初の入力欄が最初の画面から外れた（Opus のレビュー、実測 590px / 560px） | 記録 |
| 2026-12-14 | #377 | resend-after-unknown | 受付不明の確認の再送が 4xx を返したときも入力を保つ通知にし、受付済みかもしれない依頼のあとで新しい生成を開いた（thermos と Opus のレビュー） | 記録 |
| 2026-12-14 | #377 | per-call-screen-policy | 画面で固定の方針（受付拒否のあと入力を保つ）を呼び出しごとの任意引数にし、既定値と受付情報への写しが分かれた（thermos の保守性レビュー） | 記録 |
| 2026-12-14 | #377 | copy-assumes-context | 接続できなかった受付拒否にも「材料と園を確認して」と案内し、原因と次の操作が合っていなかった（thermos と Opus のレビュー）。理由ごとに原因と次の操作を組にした表 requestRejectionGuides にまとめた。copy-assumes-context の4回目で、文章のみでは防げていないため、#382 の notice-copy 試験（*-notice.tsx の文言を copy モジュールの表からだけ出す）で機械化した | ルール化 #382 |
| 2026-12-14 | #379 | manual-edit-not-inherited | 引き継がない生成前の手書きを、生成に使った材料として記録し、保存後に確認なしで失われる経路を作った。直した後も、引き継いだ手書きを下書きで書き換えると同じ経路が残った（Opus と thermos のレビュー） | 記録 |
| 2026-12-14 | #379 | conflated-state-kinds | 下書きが ready のときだけ未保存を見たため、読み込み中や保存に失敗した下書きを保存済みと同じに扱った（Opus のレビュー） | ルール化 HIRANO-728 |
| 2026-12-14 | #379 | positional-record-compare | 材料を配列の位置で記録・比較し、記録する値も既定引数で描画時のクロージャから読んだため、並べ替えや記録の時点のずれに型も試験も気づかない API にした（thermos のレビュー） | 記録 |
| 2026-12-14 | #379 | vacuous-test | drive シナリオのホームへの移動の手順が再読み込みの後にあり、修正前のコードでも合格して受け入れ条件を試していなかった（Opus のレビュー。vacuous-test の3回目） | 文章のみ: 修正前のコードで落ちるかは修正前のコードを動かさないと判定できず、静的な検査にできない。tdd の手順で、失敗する試験のコミットを修正より先に置き、修正前に落ちることを実行して確かめる。#383 で、2026-12-15 以降の vacuous-test の行にこの確認の記載を必須にした |
| 2026-12-14 | #380 | asymmetric-normalization | 旧版の文言は空白を詰め、今のソースは生のまま部分一致で比べたため、改行をまたぐ JSX テキストを変えていなくても消えた扱いにした（thermos と Opus のレビュー） | 記録 |
| 2026-12-14 | #380 | checker-scope-includes-records | 旧文言の検索に、旧文言を残すことが目的の記録（指摘の台帳、日付つきの検証証跡、旧版の要件）を含め、記録すると検査が落ちる形だった（thermos と Opus のレビュー） | 記録 |
| 2026-12-14 | #380 | fixture-couples-to-app-copy | 検査自身の試験の素材に実在する画面文言を使い、その文言を変えると試験ファイルが旧文言として挙がる形だった（thermos と Opus のレビュー） | 記録 |
| 2026-12-14 | #380 | git-quoted-paths | git の出力を -z なしで読み、日本語のパスが引用符つきで返って見逃しや例外になった（thermos のレビュー） | 記録 |
| 2026-12-14 | #383 | overstated-rule-state | 台帳の行に文言があるかを見るだけの検査を「ルール化」とし、空振りの試験そのものを防いでいないのに状態を書き換えた（thermos と Opus のレビュー） | 記録 |
| 2026-12-14 | #383 | order-dependent-check | 記載必須を最初のルール化の行より後の位置で決めたため、同じ日付の行をその上に差し込むとすり抜けた（Opus のレビュー） | 記録 |
| 2026-12-14 | #383 | unvalidated-config-shape | harness.config.json の mistakeKeyAliases の形を確かめず、配列や数値でも分かりにくいエラーになった（thermos のレビュー） | 記録 |
| 2026-12-15 | HIRANO-649 | navigated-response-body | drive シナリオが waitForResponse・page.on("response") で受けた応答の本文を読み、画面遷移のあとにタイミング次第で落ちた（HIRANO-565 と HIRANO-589 の CI、HIRANO-537 の観測）。その後 HIRANO-658 と HIRANO-680 で main に再び入った | ルール化 HIRANO-649 |
| 2026-12-15 | #385 | guard-misses-equivalent-forms | 応答本文の検査が、Promise.all の分割代入、then・catch、名前で渡した受け手、応答を補助関数へ渡す形、request.response() を追わなかった（thermos と Opus のレビュー） | 文章のみ: 構文木での値の追跡は近似で、書き方を網羅する機械化はできない。追う形と追わない形を docs/verification.md に書いた |
| 2026-12-15 | #385 | vacuous-test | 応答本文の検査の分岐（?? と論理和の演算子、once・addListener、後からの代入、不動点の繰り返し、waitForEvent の述語）を消しても試験が通った（thermos のレビュー）。分岐ごとに悪例・良例を足した。2回目の Opus レビューで、広がりすぎる側の変異（応答でない値の Promise.all・push・then）を落とす良例がないと指摘され、足した。最後に回した変異42件のうち、Request に本文を読むメソッドがないため結果が変わらない1件を除き、すべて試験が落ちることを確かめた。修正前に失敗・修正後に通過を確認 | 文章のみ: 分岐を消して落ちるかは変異を実行しないと分からず、静的な検査にできない。検査を足す PR では分岐ごとの変異を回して結果を PR に書く |
| 2026-12-15 | #385 | overstated-rule-state | 見逃す書き方が残るのに、文書で「止める」、台帳で「ルール化」と書いた（thermos のレビュー） | 文章のみ: 検査の網羅度は機械で判定できない。検査が見る形と見ない形を文書に書いてから状態を書く |
| 2026-12-15 | #385 | duplicated-ast-helpers | 新しい検査が scripts/source-assertions.mjs と同じ構文木の補助関数（単一ファイルのチェッカー、walk など）を写して持った（thermos のレビュー） | 記録 |
| 2026-12-15 | #384 | ratchet-dodge | 試験の import を一括置換したとき文字列検査の readFile の読み先まで dist に変わり、source-assertions の検出から外れたのを件数減とみなして allowlist を下げた（thermos と Opus のレビュー） | 記録 |
| 2026-12-15 | #384 | guessed-size-limit | 同意一覧の上限を応答の実際の大きさを測らずに決め、1,000 件で超える値にしていた（thermos と Opus のレビュー） | 記録 |
| 2026-12-15 | #390 | model-imports-ui | React を含まない画面の model.ts が、hook と dialog の tsx から型と画面の文言を受け取り、依存の向きが UI へ逆流した（thermos の保守性・バグ担当と Opus） | 一回限り |
| 2026-12-15 | #390 | open-string-prefix | 共通 dialog のクラスと id の接頭辞を任意の string で受け、綴りを誤っても CSS が当たらないまま型を通る（thermos の保守性・バグ担当と Opus） | 一回限り |
| 2026-12-15 | #390 | redundant-location-type | 既存の場所の型と同じ形の型を新設し、しかも呼び出し側で使わなかった（thermos の保守性・バグ担当と Opus） | 一回限り |
| 2026-12-15 | #389 | untested-branch | ログイン後の遷移で、同意を記録したあとの2分岐（フォームからならホームへ、直接開いたなら移らない）と2段階認証のあとの遷移に単体試験がなかった（Opus のレビュー） | 記録 |
| 2026-12-15 | #389 | transient-state-render | ホームへ移る前に認証済みの状態を描き、ルートの読込中に「ログイン中」とログアウト操作が一瞬押せた（Opus のレビュー） | 記録 |
| 2026-12-15 | #389 | lost-intent-on-retry | 後片付け失敗からの再試行が既定値でログイン済み表示に戻り、フォームから始めた「ホームへ移る」意図を失った（Opus のレビュー） | 記録 |
| 2026-12-15 | #389 | unsynchronized-navigation | ログイン直後に SPA の遷移を待たず page.goto する検証シナリオが7本残り、replace の遷移と重なりえた（Opus のレビュー） | 記録 |
| 2026-12-15 | #389 | copy-change-missed-references | 動きを変えたのに、検証シナリオの step 名・screen と手順書の文言が古い画面（login）のまま残った（Opus のレビュー） | 文章のみ: step 名や手順書が新しい動きを正しく言い表しているかは意味の判断が要り、文字列の一致では検出できない |
| 2026-12-15 | #389 | duplicate-state-shape | 同じ概念を状態では boolean、描画では文字列の型で持ち、既定値の引数に呼び出し側が暗に頼った（Opus のレビュー） | 記録 |
| 2026-12-15 | #389 | test-router-gap | 試験の router に戻り先のルートがなく、合格しても 404 のログが出た（Opus のレビュー） | 一回限り |
| 2026-12-15 | #389 | copy-change-missed-references | ホームへ自動で移るようにしたのに、ログイン画面のリンク「minori」を押す drive シナリオ（home-signed-in）と手順書の Gotchas を直し漏らし、CI の Drive scenarios が失敗した（CI） | 文章のみ: 動きの変更に伴う手順の見直しは意味の判断が要り、文字列の一致では検出できない |
| 2026-12-15 | #392 | mode-flag-scatter | 記録するかどうかの真偽で runScenario を6か所分岐し、trace と動画を別々の null 許容の項目に持っていた（thermos のレビュー） | 文章のみ: どの分岐を1つの値にまとめるかは設計の判断が要り機械化できない。記録の開始と終了を createRecorder にまとめ、記録を1つの recording に持たせ、撮る・撮らないの両方を試験で確かめた |
| 2026-12-15 | #392 | retake-indistinguishable | 失敗したシナリオの撮り直しを、判定した実行と同じ形で証跡と report に並べ、どちらを判定に使ったか読めなかった（thermos と Opus のレビュー） | 一回限り |
| 2026-12-15 | #392 | unbounded-retry-time | 撮り直しに時間の締切がなく、CI のジョブの上限を超えると判定の行も証跡も残らなかった（thermos と Opus のレビュー） | 一回限り |
| 2026-12-15 | #392 | premature-result-field | 保存する前に result へ trace と動画のファイル名を書き、保存に失敗してもないファイルを指していた（thermos と Opus のレビュー） | 一回限り |
| 2026-12-15 | #392 | docs-claims-unverified-behavior | artifact の中身を「<run>/evidence/ を同じ構成で残す」と書いたが、zip の最上位の構成を確かめていなかった（Opus のレビュー） | 文章のみ: 文書の主張が実物と合うかは判断が要り機械化できない。確かめていない構成の記述を消した |
| 2026-12-15 | #396 | secret-literal | 秘密情報のルールの対象を include の許可リストで並べ、追跡している drizzle の SQL やルートの .env.example を取りこぼし、逆に Git に入らない手元の .env や設定ファイルを読んで push を止める形だった（thermos 2本と Opus のレビュー） | ルール化 #396 |
| 2026-12-15 | #396 | secret-literal | 値を伏せる処理がルール単位で、同じ行を code-comment など別のルールが見つけると値が行ごと出力・baseline に出た（thermos のレビュー） | ルール化 #396 |
| 2026-12-15 | #396 | unvalidated-config-shape | ルールの scope の綴り違いを --self-test でしか止めず、redact の型と redact と text baseline の併用を確かめていなかった（thermos と Opus のレビュー）。ルールの全キーの型と値を走らせる前に確かめるようにした | ルール化 #396 |
| 2026-12-15 | #396 | recompiled-glob | 走査の対象を広げたのに glob を照合のたびに正規表現へ作り直し、検査が約3倍遅くなった（thermos のレビュー） | 一回限り |
| 2026-12-15 | #396 | secret-literal | 対象を git ls-files の追跡ファイルだけにしたため、まだ git add していない新しいファイルの鍵を commit 前の verify が見逃した（Opus の2回目のレビュー） | ルール化 #396 |
| 2026-12-15 | #396 | secret-literal | 伏せる単位が行だったため、秘密鍵の本文の行をほかのルールが見つけると出力に出た（Opus の2回目のレビュー） | ルール化 #396 |
| 2026-12-15 | HIRANO-706 | crlf-unreported | 一覧の検査が CRLF と BOM を行ごとの形の崩れと欠けとして二重に出し、原因の改行コードを示さなかった（Opus のレビュー） | 記録 |
| 2026-12-15 | HIRANO-706 | irregular-entry-ignored | ファイルを集める処理がシンボリックリンクなど通常のファイルでないものを黙って外し、一覧にあれば「実在しない」と事実と違う報告をした（Opus のレビュー） | 記録 |
| 2026-12-15 | HIRANO-706 | unhandled-missing-file | 一覧のファイルがないときに ENOENT のスタックトレースで落ち、作り方を示さなかった（Opus のレビュー） | 一回限り |
| 2026-12-15 | HIRANO-706 | untested-branch | 検査スクリプトの終了コードの分岐（ずれで 1、一致で 0、知らない引数で 2）を試験していなかった（Opus のレビュー） | 文章のみ: 分岐ごとに試験があるかは網羅率を測らないと機械で判定できない。tdd の手順で、足した分岐ごとに失敗する試験を先に書く |
| 2026-12-15 | HIRANO-706 | ignored-files-counted | 一覧を作る処理が作業ツリーを全部読み、.DS_Store など git が無視するファイルまで数えたため、案内どおり作り直すと CI で落ちる形だった（thermos のレビュー） | 記録 |
| 2026-12-15 | HIRANO-706 | version-pinned-check | 検査の対象を v0.7 に固定し、次の版を切ると現行の基準点が黙って検査から外れる形だった。v0.6 の一致の主張も検査していなかった（thermos のレビュー） | 記録 |
| 2026-12-15 | HIRANO-706 | layered-diagnostics | 対処が「作り直す」の1つなのに、行の形・重複・CRLF・並びを別々の分岐で診断し、同じ壊れ方を二重に報告する余地を作った（thermos のレビュー） | 一回限り |
| 2026-12-15 | #398 | stale-intent-flag | 離脱確認の共通 hook で、園切替の後の移動を止めない目印を立てたまま戻さず、切替が反映されないと以後の離脱確認が出なくなった（thermos の2本と Opus のレビュー） | ルール化 HIRANO-708 |
| 2026-12-15 | #398 | untested-branch | 共通 hook に足した既定値（canLeave・onDiscard）と目印を使う illust・nurie の形と、園切替が反映されない経路の試験がなかった（thermos と Opus のレビュー） | 文章のみ: どの分岐が共通化で隠れるかは差分ごとの判断が要り機械化できない。5画面の hook の試験と変異の確認を足した |
| 2026-12-15 | #398 | ambiguous-predicate-names | hook の引数 isLocked と canLeave が互いの否定に読め、seisaku は同じ値を否定して2回渡していた（thermos の保守性担当と Opus） | 一回限り |
| 2026-12-15 | HIRANO-707 | vacuous-test | drive の step と試験のステータス判定が、何も確かめずに合格できた（2026-12-13 の振り返りで #291・#299・#304・#311・#314・#329・#352・#359 から集計）。Opus のレビューで、操作の前の判定や対象0件の測定でも step の条件を満たす穴を指摘され、操作の後の判定だけを数え、測る前に対象を waitFor する形にした。drive は修正前のシナリオで9本が判定0回の step で失敗し、判定を足した後に全56本が通った。判定を数える部分は変異5種で試験が落ちることを確かめた。修正前に失敗・修正後に通過を確認 | ルール化 HIRANO-707 |
| 2026-12-15 | HIRANO-707 | guard-misses-equivalent-forms | ステータスの弱い判定のルールが、逆向き（200 と status の順）、400 <= status、statusCode の書き方を見逃した（Opus のレビュー）。正規表現と自己検査の悪例に足し、見ない形（改行した呼び出し、res.ok）を message に書いた | ルール化 HIRANO-707 |
| 2026-12-15 | HIRANO-707 | vacuous-test | 判定を数える仕組みの試験が ledger を単体で呼ぶだけで、シナリオへのつなぎ（step の判定、まとめた判定の失敗、差し替えの戻し）を消しても通った（Opus のレビュー）。つなぎを playScenario に出して試験し、つなぎを壊す変異で試験が落ちることを確かめた。修正前に失敗・修正後に通過を確認 | 文章のみ: どの配線に試験が届いているかは網羅率を測らないと機械で判定できない。tdd スキルの手順（壊したときに試験が落ちることを先に確かめる）で扱い、つなぎは playScenario に出して試験する |
| 2026-12-15 | HIRANO-707 | vacuous-test | 判定を数える仕組みに、2回目の Opus レビューで4つの抜けが見つかった。別のページの Locator の待ちが主ページの判定に数えられた、Page の selector 系の操作・blur・touchscreen を操作として数えなかった、操作より前に始めた待ちを操作の後の判定に数えた、locator.waitForFunction を数えなかった。Locator.page() で持ち主のページを確かめ、待ちの開始時点の操作の数を控える形にした。各穴を突く試験を足し、変異7種で試験が落ちることを確かめた。修正前に失敗・修正後に通過を確認 | ルール化 HIRANO-707 |
| 2026-12-15 | HIRANO-707 | guard-misses-equivalent-forms | ステータスの弱い判定のルールが、assert( の関数呼び出し、分割代入した status、assert.equal(status >= 400, true)、notDeepEqual を見逃した（2回目の Opus レビュー）。正規表現と自己検査の悪例に足した | ルール化 HIRANO-707 |
| 2026-12-15 | HIRANO-707 | expected-from-implementation | 試験が数える操作の一覧を実装の COUNTED_ACTIONS から作っていたため、一覧から click を消しても試験が通った。偽の関数も引数を無視していた（2回目の Opus レビュー）。期待する一覧を試験に固定で書き、偽の関数が引数を返すようにした | 記録 |
| 2026-12-15 | HIRANO-707 | docs-claims-unverified-behavior | runtime.md に「別のページでの操作は数えない」と書いたが、Locator の prototype は全ページで共有され、別ページの待ちを数えていた（2回目の Opus レビュー）。実装を文書に合わせ、別ページの試験を足した | 文章のみ: 文書の主張が実装と合うかは機械で判定できない。verify スキルの runtime.md に数えない経路を書き、主張は drive-checks の試験で裏付ける |
| 2026-12-15 | HIRANO-707 | sentinel-collides-with-value | playScenario が捕まえた失敗を null で「失敗なし」と区別していたため、シナリオが null を投げると合格になった（Codex のレビュー）。捕まえたかどうかを別に持つ形にし、null と undefined で止まる試験を足した | 記録 |
| 2026-12-15 | #339 | placeholder-config-in-command | rollback の手順を、account_id がプレースホルダのままのリポジトリの config で実行する形に書いた（Opus のレビュー） | 記録 |
| 2026-12-15 | #339 | unstaged-only-diff-check | deploy 前の確認を `git diff --stat` で書き、staged の変更と未追跡のファイルが build に入っても config だけの変更と誤認する手順だった（Codex のレビュー） | 記録 |
| 2026-12-15 | #400 | untested-branch | 置き換え前の挙動を固定する試験が、input-retention の readChanges と usage の保存状態全体という2つの呼び出しに配列を届けていなかった（thermos のバグ担当と Opus。untested-branch の4回目で、文章のみが続いたので機械化する） | ルール化 HIRANO-717 |
| 2026-12-15 | HIRANO-551 | guard-misses-equivalent-forms | 新しい危険APIのルールが Math["random"]、const { env } = process、node:process の import、el["innerHTML"]、document.write、srcDoc を見逃した（thermos と Opus のレビュー）。正規表現と自己検査の悪例に足した | ルール化 HIRANO-551 |
| 2026-12-15 | HIRANO-551 | abstraction-bypasses-source-guard | 保存領域を webStorage() に寄せたことで、画面が保存領域を使わないことを localStorage・sessionStorage の文字列で確かめる試験が、webStorage( 経由の保存を素通しするようになった（thermos と Opus のレビュー）。13か所の正規表現に webStorage( を足した | 記録 |
| 2026-12-15 | HIRANO-551 | docs-contradicts-check | docs/verification.md のルール数が 16 のままで、検査の出力（20）と食い違った（thermos のレビュー）。記述を直し、ルール数が harness.config.json と同じことを試験で確かめるようにした | ルール化 HIRANO-551 |
| 2026-12-15 | HIRANO-551 | unconstrained-option-type | StoredDatasetScript の fallback が allowed の値に含まれることを型で保証しておらず、誤記が satisfies を通った（thermos と Opus のレビュー）。値の型をジェネリクスにし fallback を NoInfer で縛った | 記録 |
| 2026-12-15 | HIRANO-551 | examples-name-missing-api | ルールの good 例に、リポジトリにない random.next() と parseConfig(c.env) を書いた（thermos のレビュー）。実在する形に直した | 記録 |
| 2026-12-15 | HIRANO-551 | guard-misses-equivalent-forms | 危険APIのルールが、バッククォートの node:process の import と、innerHTML への論理代入（OR・AND・null 合体の代入）を見逃した（Codex のレビュー）。正規表現と自己検査の悪例に足した | ルール化 HIRANO-551 |
| 2026-12-15 | HIRANO-551 | overbroad-pattern | 分割代入の検出が } = Math・} = process の全部に当たり、const { max } = Math のような正しい書き方も止めた（Codex のレビュー）。取り出す名前が random・env のときだけに絞り、良例に足した | 記録 |
| 2026-12-15 | #402 | raw-timer | drive シナリオで競合を再現するのに PUT を `setTimeout` の400msで遅らせ、遅い環境では修正前のコードでも落ちない試験にしていた（thermos と Opus のレビュー）。PUT を Promise で止めて保存中の状態を確かめてから開放する形にし、修正前に失敗・修正後に通過を確認した | 記録 |
| 2026-12-15 | #402 | route-left-active | シナリオの途中で足した `page.route` を外さず、後に手順を足すと PUT の遅延が残る形だった（thermos と Opus のレビュー） | 一回限り |
| 2026-12-15 | HIRANO-701 | guard-misses-equivalent-forms | 時計のルールが、new を付けない Date()、Date?.now、Date. now、new globalThis.Date()、型注釈つきの分割代入を見逃した（thermos と Opus のレビュー）。ルールに足し、悪例の試験を加えた | ルール化 HIRANO-701 |
| 2026-12-15 | HIRANO-701 | claims-map-missing-rule | 新しい harness のルールを agent-claims.json の検査先の表に載せなかった（thermos と Opus のレビュー）。deterministic-constraints に足した | 記録 |
| 2026-12-15 | HIRANO-701 | overgeneral-test-guidance | 文書とルールのメッセージに「試験は既存の注入口で時刻を固定する」と書いたが、注入口のない呼び出しが残っていた（thermos のレビュー）。注入口がなければ t.mock.timers を使うと書き直した | 一回限り |
| 2026-12-15 | HIRANO-718 | untested-branch | providerCost の判定で、合計照合の native 側・行が null・空白の ID・桁あふれ・余分なキーを許す側の試験がなく、壊れ方ごとの名前もなかった（thermos と Opus のレビュー）。名前つきの表にして足し、native 側の照合を外すと落ちることを確かめた | ルール化 HIRANO-717 |
| 2026-12-15 | HIRANO-702 | guard-misses-equivalent-forms | raw-fetch のルールが、別名への代入（const send = fetch;）、(0, fetch)()、Reflect.apply(fetch)、globalThis?.["fetch"]、括弧付きの別名 (fetch)、self.fetch の試験の欠けを見逃した（thermos・Opus・Codex のレビュー）。正規表現と自己検査の悪例、リポジトリ側の試験に足した | ルール化 HIRANO-702 |
| 2026-12-15 | HIRANO-702 | unconstrained-option-type | postAuth の body を object にし、endpoint と送る中身の組を型で縛らなかった（thermos と Opus のレビュー）。endpoint ごとの body の型の表で引くようにした | 文章のみ: 引数どうしの型の対応が要るかは API ごとの判断で、lint では見分けられない |
| 2026-12-15 | HIRANO-702 | misleading-name | getSameOriginFile が任意の URL を受け、名前の「同一オリジン」を保証していなかった（thermos と Opus のレビュー）。引数を / で始まるパスの型にした | 一回限り |
| 2026-12-15 | HIRANO-702 | rule-message-misdirects | raw-fetch の message が新しい通信を platform/api-client.ts に足すよう誘導し、各機能の model に request を注入する既存の形と食い違った（thermos のレビュー）。model に置く形を先に書き、postAuth の対象を列挙した | 一回限り |
| 2026-12-15 | #405 | docs-contradicts-check | 受け入れ手順書の「計画の選び方」の表がスクリプトの規則を写していて、検証ドライバの範囲とレシピの README の扱いがすでに食い違っていた（thermos と Opus のレビュー） | 文章のみ: 表を消して規則の正本をスクリプトと試験に置いた。手順書と実装の写しの有無は機械で判定できない |
| 2026-12-15 | #405 | untested-branch | 検証ドライバだけを変えると計画が「一括で回す」と「なし」を続けて出した。描画のその分岐に試験がなかった（thermos と Opus のレビュー） | ルール化 HIRANO-717 |
| 2026-12-15 | #405 | forked-module-resolution | import の解決を feature-map と別に書き、`.js` 付きの指定の扱いが2か所で食い違った。feature-map 側は `.js` 付きの部品を拾えていなかった（thermos のレビュー） | 記録 |
| 2026-12-15 | #405 | handwritten-dependency-list | 検証ドライバの一覧とシナリオの扱いを手で並べ、`cloudflare-dev.mjs`・`scenarios/support/`・client が使うパッケージ・CSS の変更でシナリオを選び漏らした（thermos と Opus のレビュー）。import をたどって求める形に直した | 記録 |
| 2026-12-15 | #405 | underspecified-verdict-rules | 受け入れ判定の規則で、不合格と未確認が両方あるとき・CI が待ち状態のとき・CI の代わりの検査に drive が入らないときの扱いが決まっていなかった（thermos と Opus のレビュー） | 一回限り |
| 2026-12-15 | #405 | tool-absent-at-target | 受け入れ計画のスクリプトを対象コミットの作業ツリーで動かす手順にしたため、このスクリプトより前のコミットやスクリプト自体を変える PR を判定できなかった（Opus のレビュー）。最新の main から `--head` で対象を読む形に直した | 一回限り |
| 2026-12-15 | #405 | docs-contradicts-check | 受け入れ手順書が「条件の見出しの下の小見出しを含む」と「対象外は読まない」の両方を書き、条件の読み取りは小見出し「対象外」の下も読んでいた（Opus の再レビュー） | 文章のみ: 手順書の文と読み取りの規則の一致は機械で判定できない。小見出し「対象外」を読まない試験を足した |
| 2026-12-15 | #405 | rename-drops-old-path | 変更ファイルを `--name-status` で読むとき改名の新しいパスだけを残し、元のシナリオや画面の影響を落とした（Opus の再レビュー） | 記録 |
| 2026-12-15 | #405 | silent-none-fallback | client が使うパッケージの変更でどの画面にも届かないとき、一括にも API にも当たらず「画面に出る変更がない」になった（Opus の再レビュー） | 記録 |
| 2026-12-15 | #405 | unmatched-fence-close | 条件の読み取りがコードブロックの区切りを種類と長さで照合せず、4つの ` の中の3つの ` で外に出たと扱った（Codex のレビュー）。修正前に失敗・修正後に通過を確認 | 記録 |
| 2026-12-15 | #407 | duplicate-is-record | packages/features の IndexedDB 下書きストアが contracts の isRecord を使わず、同じ判定の isRecord を独自に定義していた（samwise の指摘、本人依頼）。既存の補助関数を写して持つ点で #385 の duplicated-ast-helpers と同じ型 | ルール化 #407 |
| 2026-12-15 | #407 | raw-use-blocker | mail-compose/navigation-guard.tsx が compose-leave-guard を通さず useBlocker を直接 import していた（samwise の指摘、本人依頼）。ほかの画面で増えないようにしたが、このファイルは園の切り替え中に通す遷移と処理中の園選択の扱いが compose と違うため allow に残した | ルール化 #407 |
| 2026-12-15 | #408 | motion-replays-on-reorder | key 付きの一覧の行に入りの CSS animation を付けたため、ピン留めで並べ替えると React が動かした行の動きが最初からやり直された（thermos と Opus のレビュー）。動きを一覧の ul へ移し、ピン留め後に動きが走らないことを drive で確かめた | 記録 |
| 2026-12-15 | #408 | unsupported-selector-in-list | reduced-motion の上書きのセレクタの並びに dialog:modal を混ぜたため、:modal を解釈できない古い WebKit では上書き全体が捨てられる（Opus のレビュー）。dialog[open] にした | 記録 |
| 2026-12-15 | #408 | vacuous-test | motion.css の試験が reduced-motion の上書きの有無だけを見て、上書きが元の規則より前にあって効かない場合も通った（thermos のレビュー）。規則の順序を比べる形にし、上書きを前へ移した CSS で修正前に失敗・修正後に通過を確認 | 文章のみ: 規則が実際に勝つかはカスケードを解かないと分からず、汎用の静的検査にしにくい。動きの CSS は motion-css の試験で順序まで確かめ、drive の motion-entrance で computed style を見る |
| 2026-12-15 | #408 | measure-during-animation | 入りの動きを足したのに、位置を測る drive シナリオ（safe-area の確認ダイアログ、ai-draft-editor-layout の下書き欄）が動きの途中の矩形を測りうる状態だった（thermos のレビュー）。測る前に support/motion.mjs の settleMotion で有限の動きの終わりを待つ | 記録 |
| 2026-12-15 | HIRANO-723 | scroll-geometry-not-remeasured | 縮む列の進み具合をスクロールのたびに測り直す一方、回転・セーフエリア・上の要素の高さが変わっても測り直さず、毎フレーム強制レイアウトも起こしていた（thermos のバグ担当と Opus のレビュー）。固定が始まる位置と縮む距離をマウント・resize・body の大きさの変化で測って保持し、スクロール中は計算だけにした | 記録 |
| 2026-12-15 | HIRANO-723 | vacuous-test | drive のフォーカスの確かめ方が、行がもともと見えている位置で focus するため scroll-margin を消しても通り、reduced-motion の手順はスクロールせずに「形が変わらない」と書いていた（thermos のレビュー）。先にボタンを列の裏へ隠してから focus し、reduced-motion でもスクロールして測る形にし、scroll-margin を消した CSS で修正前に失敗・修正後に通過を確認 | 文章のみ: 試験が守る振る舞いを消して落ちるかは変異を実行しないと分からず、静的な検査にできない。drive の新しい確かめは、守る CSS を消して落ちることを PR で確かめる |
| 2026-12-15 | HIRANO-723 | design-constant-copies | 縮む距離 96px を TS と drive に、AI App の色の対応をホームのカードと丸の列に、選んだ印の動きの時間を motion.css と別に持った（thermos の保守性担当）。距離は CSS 変数を正本にして TS と drive が読み、色は data-ai-app の1か所に、時間は motion-tokens.ts にして motion.css との一致を試験で確かめる | 記録 |
| 2026-12-15 | HIRANO-723 | stringly-typed-callback | 部品が AiRunFeatureId を知っているのに onSelect を string で返し、受け手がまた解析していた（thermos の保守性担当）。onSelect を AiRunFeatureId と null で受ける形にし、解析の関数を消した | 記録 |
| 2026-12-15 | HIRANO-556 | unanchored-pattern | テスト名を拾う正規表現の前に境界がなく、`/x/.test("T-…")` のような正規表現の呼び出しまでテスト名として数えた（thermos のバグ担当と Opus のレビュー）。直前の `.`・識別子文字を除き、`t.test` だけを許して、悪例を試験に足した | 文章のみ: 何を境界とみなすかは対象の文法ごとに違い、静的な検査にできない。新しい正規表現の検査は、誤検知と見逃しの両方の悪例を試験に置く |
| 2026-12-15 | HIRANO-556 | unvalidated-config-shape | req-trace が要件の index と baseline の形を確かめず、priority の表記ゆれで黙って対象外にし、baseline の欠けで TypeError になった（thermos の2本）。読み込みの直後に parseRequirements・parseBaseline で形を確かめて止めるようにした | 文章のみ: 入力ファイルごとに形が違い、共通の型で一律に検査できない。境界で解析する原則（principle-boundary-discipline）で扱う |
| 2026-12-15 | HIRANO-556 | rule-message-misdirects | baseline の T-ID が対象から外れたときも「テストから参照されるようになった」と表示した（thermos の2本と Opus のレビュー）。参照された場合と対象外になった場合で文言を分けた | 文章のみ: 文言が原因を正しく言い当てているかは判断が要り、機械で確かめられない。分岐ごとの文言を試験で固定する |
| 2026-12-15 | HIRANO-556 | silent-none-fallback | index にない T-ID（打ち間違い）をテスト名に書いても黙って無視し、シナリオの testIds を読めない書き方でも黙って0件にした（thermos のバグ担当と保守性担当）。どちらも失敗として報告するようにした | 文章のみ: 「読めなかった」を「ない」と区別すべき箇所はデータの意味で決まり、静的に見つけられない。新しい検査は読めない入力を失敗にする試験を置く |
| 2026-12-15 | #412 | vacuous-test | fuzzOptions に numRuns を渡し忘れると NaN になり、fast-check が試行0回のまま合格した（Opus のレビュー）。numRuns が1以上の整数でなければ fuzzOptions が例外で止める形にし、省いた呼び出しの試験で修正前に失敗・修正後に通過を確認 | ルール化 #412 |
| 2026-12-15 | #412 | vacuous-test | 招待の同時実行のプロパティが、すべての操作が衝突で断られても合格した（thermos の保守性担当と Opus のレビュー）。少なくとも1件は通ることを検査し、交互実行の仕組みには読んでから書く競合を見つける単体試験を足した。batch に元の文を渡さない変異で修正前に失敗・修正後に通過を確認 | 文章のみ: 何も起きない回を合格にしないかは不変条件ごとの判断が要り、静的に判定できない。新しいプロパティは変異で落ちることを PR で確かめる |
| 2026-12-15 | #412 | docs-claims-unverified-behavior | property-testing.md に、招待のプロパティテストには build:test-workers も要ると書いたが、試験は Miniflare にインラインの worker を渡していて要らなかった（thermos 2本と Opus のレビュー）。一文を消し、ルートから回せる形のコマンドを実行して確かめた | ルール化待ち HIRANO-724 |
| 2026-12-15 | #412 | floating-rejection | 同時実行の drive が Promise.all を await しないまま待ちを回し、途中の reject が unhandledRejection になって seed と反例が出なかった（thermos のバグ担当と Opus のレビュー）。Promise.allSettled で集めて最後に投げ直し、例外の単体試験を足した | 記録 |
| 2026-12-15 | #412 | hang-without-timeout | 同時実行の「全員が待ちに着いた」判定が、1リクエストが D1 を同時に2つ呼ぶと永久に成り立たず、timeout もないので止まり続けうる（thermos 2本と Opus のレビュー）。同じリクエストの2つ目の待ちを例外にし、test に timeout を付け、単体試験を足した | 記録 |
| 2026-12-15 | #412 | untested-branch | 同時実行の受け入れが最初のリンクだけを使い、再送後の最新リンクでの受け入れと競合の経路を試していなかった（Opus のレビュー）。最新リンクでの受け入れを操作に足した | ルール化 HIRANO-717 |
| 2026-12-16 | #413 | wait-matches-busy-state | drive シナリオ home-favorites が、並べ替えの完了を、保存中にも同じ値になる `aria-disabled="true"` で待ち、PUT の途中で次の Enter を押してアプリに無視され、失敗の知らせを待って時間切れになった（main の CI）。並べ替えと保存の両方が済んだときだけ成り立つ状態を待つ形にし、PUT を遅らせて修正前に失敗・修正後に通過を確認した | 記録 |
| 2026-12-16 | #414 | rewrote-dated-history | 日付つきの過去の記録（HIRANO-648 の節）の版を、当時まだない最新版へ置換で書き換えていた（thermos の code-quality レビュー）。版を外した | 記録 |
| 2026-12-16 | #415 | theme-variant-untested | ダークで主色・緑・黄を上書きせず、暗い面で部品の 3:1 を割っていたのに、コントラストの試験が部品の組にそれらを含めていなかった（thermos・Opus のレビュー）。ダークの値を足し、試験の部品に主色・緑・黄・危険色を加えた | 記録 |
| 2026-12-16 | #415 | alias-changes-meaning | 旧名を別名で残したが `--primary-light` が淡い色から濃いホバー色に変わり、起動演出の光が逆転した（thermos・Opus のレビュー）。起動演出を専用の `--color-accent-glow` に移した | 記録 |
| 2026-12-16 | #415 | guard-misses-equivalent-forms | raw-css-* の正規表現が大文字・色名・`color()`・`drop-shadow()`・2つ目以降の値を見逃し、セレクタの `#abc` を誤検出した（thermos のレビュー）。正規表現と自己検査の例に足した | ルール化 #415 |
| 2026-12-16 | #415 | derived-record-unverified | 書体の試験が文字の一覧のテキストだけを見て woff2 を見ず、一覧だけ直しても通った（thermos・Opus のレビュー）。manifest.json に woff2 の sha256 を記録して試験で照合した | 記録 |
| 2026-12-16 | #418 | untested-branch | UI ランダムウォークのリンク候補の絞り込みと、role=alert のない失敗表示の判定をブラウザ側に閉じ、試験がなかった（thermos 2本と Opus のレビュー）。属性の配列を受け取る関数に分け、除外の条件ごとに試験した | ルール化 HIRANO-717 |
| 2026-12-16 | #418 | late-event-misattributed | 歩のあとに届いたコンソールエラーを次の歩の着いた画面に付け、fingerprint の画面を取り違えた（thermos と Opus のレビュー）。起きた時点の URL の画面で記録し、遅れた分は前の歩に足す | 記録 |
| 2026-12-16 | #418 | repro-input-missing | ランダムウォークの再実行のコマンドに、候補のリンクを左右する画面サイズがなかった（thermos と Opus のレビュー） | 記録 |
| 2026-12-16 | #418 | spec-exclusion-ignored | fuzzing.md が失敗に数えない 4xx を、ブラウザの「Failed to load resource」の console-error として数えていた（thermos と Opus のレビュー）。除いて試験した | 記録 |
| 2026-12-16 | #417 | untested-branch | 止めた App の再生成の拒否と、止める前に受け付けた Run が完了・精算まで進むことを試していなかった（Opus のレビュー）。両方を1つの API 試験に足した | ルール化 HIRANO-717 |
| 2026-12-16 | #417 | status-only-error-mapping | 受付の 403 を本文の code を見ずに権限の拒否にまとめたため、作成中に App を止められると入力と下書きを消していた（thermos のバグ担当と Opus のレビュー）。code が AI_FEATURE_SUSPENDED の 403 を入力を残す拒否に分け、文章系と画像系に試験を足した | 記録 |
| 2026-12-16 | #417 | db-domain-unchecked | 停止表の feature_id と理由を DB で制約せず、手作業の行1つで園一覧が全員分失敗しうる形だった（thermos 2本と Opus のレビュー）。Core 6 の ID と理由の形を CHECK にし、migration の試験で拒否を確かめた | 記録 |
| 2026-12-16 | #417 | nullable-check-branch | 運営監査の CHECK の OR 分岐で、理由が NULL だと比較が NULL になり行が通っていた（自分の migration 試験で発見）。分岐に IS NOT NULL を足した | 記録 |
| 2026-12-16 | #417 | copy-assumes-context | 止めた App の作成画面に「まだ公開されていません／準備中」と出ていた（Opus のレビュー）。利用状態を available・unpublished・suspended の3つにし、一時停止中の文を出した | 文章のみ: 文言が成り立つ状態かは判断が要り機械化できない。状態を型の3値にして文言を分けた |
| 2026-12-16 | HIRANO-547 | exit-code-conflation | fuzz-release.mjs が読めない JSON・知らない引数・存在しない base を未捕捉の例外にし、止める条件や「テストを弱めた」と同じ終了コード 1 で終えていた（thermos の2本） | 記録 |
| 2026-12-16 | HIRANO-547 | unvalidated-config-shape | triage の入力で、一致の ID の重なり・seed の型・起点の形を確かめず、同じ ID の二重数えで再発 2 回目と誤って止めた（thermos と Opus のレビュー）。validateRun で断るようにした | 文章のみ: 入力ファイルごとに形が違い、共通の型で一律に検査できない。境界で解析する原則（principle-boundary-discipline）で扱う |
| 2026-12-16 | HIRANO-547 | guard-misses-equivalent-forms | weaken の diff 解析が git の表示設定（mnemonicPrefix・noprefix）、日本語や空白を含むパス、別のファイルへの同じ行の追加、numRuns の上げ下げの組み合わせを見逃した（thermos と Opus のレビュー）。name-status -z とファイルごとの diff、多重集合の照合にして試験に足した | ルール化 HIRANO-547 |
| 2026-12-16 | HIRANO-547 | docs-contradicts-check | fuzz-release の SKILL.md が FUZZ_RUNS=10 のコマンドを写して property-testing.md と食い違い、判定の止める範囲も fuzzing.md の「その回の実行と起票を止め」と食い違った（thermos と Opus のレビュー） | ルール化 HIRANO-727 |
| 2026-12-16 | HIRANO-547 | duplicated-ast-helpers | 既知の失敗のキーと fingerprint の書式の検査を fuzz-core と別に書き直した（thermos のレビュー）。fuzz-core の knownKey・parseKnownFailures・parseFingerprint に1つにした（文の並びや分け方が違う書き直しなので、HIRANO-729 の検査では見つからない） | ルール化 HIRANO-729 |
| 2026-12-16 | #421 | optional-check-breaks-verdict | 失敗にしない約束の a11y 検査（--axe）で、axe の注入や実行が例外を出すとシナリオが失敗になった（Opus のレビュー）。検査できなかったことを step に残し、判定に影響させない | 記録 |
| 2026-12-16 | #421 | evidence-leaks-input-values | axe の結果の selector と failureSummary に、属性値（短い入力値や href）がそのまま入っていた（Opus と thermos のバグ担当のレビュー）。selector の属性値を伏せ、check の ID とコントラストの数値だけを残す | 記録 |
| 2026-12-16 | #421 | aggregate-keeps-first-value | 規則ごとの集計で、step によって違う impact を最初に見た値に固定し、重いほうを落とした（Opus と thermos の保守性担当のレビュー） | 記録 |
| 2026-12-16 | #421 | unescaped-markdown-cell | axe の説明文の `<html>` などのタグを Markdown の表へそのまま出した（Opus のレビュー） | 記録 |
| 2026-12-16 | #421 | silent-none-fallback | `drive axe --evidence` に誤ったパスを渡しても「axe の結果がない」で成功した（thermos のバグ担当のレビュー）。result.json が1件もなければ durations と同じく失敗にした | ルール化 HIRANO-736 |
| 2026-12-16 | #421 | untested-branch | 一覧から撮り直しを除く分岐を、試験のない CLI 側に書いた（thermos の保守性担当のレビュー）。描画の関数へ移して試験した | ルール化 HIRANO-717 |
| 2026-12-16 | #421 | duplicated-ast-helpers | 規則の集計（step ごとと規則×画面ごと）を同じ形で2つ書いた（thermos の保守性担当のレビュー）。aggregateRules に1つにした（同じ形の繰り返しが関数の中にあるため、HIRANO-729 の検査では見つからない） | ルール化 HIRANO-729 |
| 2026-12-16 | HIRANO-620 | stale-intent-flag | 劇脚本の保存できない編集の印を真偽値で持ち、本文と結び付けなかったため、版を戻している間の編集で印が残ったまま古い本文を自動保存した（thermos の2本と Opus のレビュー）。印を「どの本文の上で保存できなくなったか」に替え、保存できない間は自動保存しない試験を足した | 文章のみ: useState の印で、何に結び付けるべきかは画面ごとの判断が要る（HIRANO-708 のルールは useRef の真偽値だけを見る） |
| 2026-12-16 | HIRANO-620 | conflated-state-kinds | 劇脚本の画面が下書きの ready のときだけ未保存を見たため、保存に失敗した下書き（unavailable）を保存済みと同じに扱い、離脱確認と再生成の止めが外れた（thermos のバグ担当のレビュー）。製作計画と同じく未保存の下書きの対象を ready と loading でだけ更新する。conflated-state-kinds の3回目 | ルール化 HIRANO-728 |
| 2026-12-16 | HIRANO-620 | duplicated-ast-helpers | 下書きの全文コピーで、劇脚本の見出しつき全文を contracts の gekiScriptText と別に組み立てた（thermos の保守性担当のレビュー）。contracts の textResultCopyText に1つにした。duplicated-ast-helpers の3回目（組み立て方が違う書き直しなので、HIRANO-729 の検査では見つからない） | ルール化 HIRANO-729 |
| 2026-12-16 | #424 | theme-variant-untested | 生成待ちの光に、ダークで上書きのない --color-accent-glow を使い、暗い面で文字のコントラストが約 1.9:1 に落ちた（thermos のバグ担当と Opus のレビュー）。ダーク用の --color-busy-glow を足し、光の濃さを下げた | ルール化 HIRANO-734 |
| 2026-12-16 | #424 | stale-intent-flag | 共有フォームの「コピーしました」を本文と結び付けず、編集や版の復元の後も表示が残った（thermos のバグ担当と Opus のレビュー）。コピーした本文と今の本文が同じときだけ見せる | 文章のみ: useState の印で、何に結び付けるべきかは画面ごとの判断が要る（HIRANO-708 のルールは useRef の真偽値だけを見る） |
| 2026-12-16 | #424 | unloaded-component-style | CopyLabel の CSS を作成画面の CSS に置いたため、それを読まない /ai/shared-form で SVG が既定の大きさで描かれた（Opus と thermos の保守性担当のレビュー）。部品が自分の CSS を import する形にした | 記録 |
| 2026-12-16 | #424 | reduced-motion-transform-jump | motion の MotionConfig reducedMotion="user" は位置・大きさを動かさないのではなく終わりの値へ飛ばすため、reduced-motion でも離脱確認が 8px 沈んで縮んだ（Opus のレビュー）。useReducedMotion で exit を透明度だけにし、drive で transform を確かめた | 記録 |
| 2026-12-16 | #424 | stagger-on-late-insert | 下書きの段落を時間差で出す規則を子要素すべてに当て、あとから出る通知や版の一覧まで遅れて現れた（Opus のレビュー）。最初に描く段落だけに絞り、通知に動きがないことを drive で確かめた | 記録 |
| 2026-12-16 | #424 | layout-owner-split | 2列の外側の余白を form に置いたため、form を列の中に入れた nurie と illust で右の列が 1.25rem 上にずれた（thermos の2本と Opus のレビュー）。余白と幅を .compose-layout に集めた | 記録 |
| 2026-12-16 | #424 | rename-drops-old-path | 作成画面のクラス名を共通化したとき、手で回す受入の補助スクリプト（tests/helpers）の古いセレクタを残した（thermos の保守性担当と Opus のレビュー）。新しいクラスに置き換えた | 文章のみ: 補助スクリプトは CI で動かず、どのクラス名が過去の記録として残るべきかは判断が要る |
| 2026-12-16 | HIRANO-734 | guard-misses-equivalent-forms | ダークの色トークンの網羅検査が、2つ目の dark・system ブロック、@media の外の system、コメントにした宣言、ダークの上書きからの var() 参照、例外のトークンと上書きのない別名を決めた場所の外で使うこと、dark と system の値の違いを見逃した（thermos と Opus のレビュー）。検査と悪い例に足した | ルール化 HIRANO-734 |
| 2026-12-16 | HIRANO-629 | retention-gap | 品質改善のために提供された本文の写しに保持期限がなく、06 の保持期間の表にも載っていなかった（thermos のバグ担当と Opus のレビュー）。提供から90日の期限の列と定期削除、06 の行を足した | 記録 |
| 2026-12-16 | HIRANO-629 | orphan-consent | 本文の提供で同意を記録したあと評価の送信に失敗したときと、評価を送り直したときに、写しのない有効な同意が残った（thermos のバグ担当のレビュー）。画面は失敗時に同意を取り消し、API は送り直しでその結果のほかの同意を撤回する | 記録 |
| 2026-12-16 | HIRANO-629 | domain-reaches-sibling-table | 同意の撤回の処理が feedback_submissions を直接書き、同意の router が品質改善の分岐を持った（thermos の保守性担当のレビュー）。撤回に追加の文を渡す形にし、品質改善の判断は feedback 側の hooks へ移した | 記録 |
| 2026-12-16 | HIRANO-629 | one-shot-undo | 本文の提供の取り消しを提供した直後の画面でしか出さず、開き直すと取り消せなかった（Opus のレビュー）。開いたときに同意の一覧を読み、提供中なら取り消しを出す。drive で再読み込み後の取り消しを確かめた | 記録 |
| 2026-12-16 | HIRANO-629 | live-region-remount | 評価のあとの role=status を毎回新しく差し込み、焦点もボタンの消滅で失われた（Opus のレビュー）。status は常に置いて文言だけ変え、操作のあと次のボタンへ焦点を移す | 記録 |
| 2026-12-16 | HIRANO-629 | purpose-blind-side-effect | 同意の撤回で、品質改善の同意でも規約の同意がなければセッションを終えていた（Opus のレビュー）。撤回した記録が規約・プライバシーのときだけ終える | 記録 |
| 2026-12-16 | HIRANO-629 | status-only-error-mapping | 品質改善の同意の 403・409 を本文の code を見ずに「送れませんでした」にまとめた（Opus のレビュー）。code ごとに分け、版が古いときは開き直しを案内する | 文章のみ: どの code を利用者向けに分けるかは API と画面ごとの判断が要り、機械では決められない |
| 2026-12-16 | HIRANO-629 | duplicated-ast-helpers | Run ID と同意 ID の形式検査、文章機能の SQL、POST の要求の組み立てを既存と別に書いた（thermos の保守性担当と Opus のレビュー）。contracts の isRunIdentifier・isConsentIdentifier、textFeatureRun、jsonMutationInit に集めた（HIRANO-729 の検査で見つかるのは ID の形式と SQL。POST の要求の組み立ては見つからない） | ルール化 HIRANO-729 |
| 2026-12-16 | HIRANO-629 | untested-branch | 結果の行がある画像の Run と、規約の同意 ID を consent_id に渡したときの拒否を試していなかった（thermos のバグ担当のレビュー）。feedback.test.mjs に足した | ルール化 HIRANO-717 |
| 2026-12-16 | HIRANO-629 | batch-step-ignores-guard | D1 の batch で、評価の書き込みが条件で断られても次の文（ほかの同意の撤回）が無条件に動き、409 の送信でも有効な同意を撤回した（Opus の再レビュー）。撤回の文にも書き込みと同じ条件を付け、断った送信で同意が残る試験を足した | 記録 |
| 2026-12-16 | HIRANO-629 | orphan-consent | 写しを90日で消したあとと、提供の失敗後の後始末にも失敗したときに、写しのない有効な同意が残り「提供中」と出た（Opus の再レビュー）。期限の削除で同意も撤回し、後始末に失敗したら取り消しを出す | 文章のみ: どの操作が同意と写しを食い違わせるかは操作ごとの判断が要り、表の制約だけでは表せない |
| 2026-12-16 | HIRANO-629 | status-only-error-mapping | 403 の CONSENT_REQUIRED を接続の失敗の文言にしていた（Opus の再レビュー）。規約への同意を案内する失敗に分けた | 文章のみ: どの code を利用者向けに分けるかは API と画面ごとの判断が要り、機械では決められない |
| 2026-12-16 | #429 | duplicated-ast-helpers | 設定画面の試験が、react-router の読み込み・fetch の差し替え・描画の待ちを tests/helpers/garden-route.mjs と別に書き直した（thermos の保守性担当のレビュー）。renderSignedInRoute に切り出して共有した（ルートの試験は対象外で、書き方も違うため、HIRANO-729 の検査では見つからない） | ルール化 HIRANO-729 |
| 2026-12-16 | #429 | theme-variant-untested | 画面を変えた PR の本文に「ライト・ダークで確かめた」と書いたが、drive の証跡はライトだけでダークの画像がなかった（Opus のレビュー）。ダークを撮って Linear に添付した | 文章のみ: どの画面をダークで撮るかは変更ごとの判断が要り、drive のシナリオに必ずダークを足すかは別に決める |
| 2026-12-16 | #429 | floor-not-raised | 試験を足したのに test-floor.json の root の下限を上げず、次に上げるまでその試験を消しても検査が通る状態だった（Opus のレビュー）。--raise root 1637 を実行した | 記録 |
| 2026-12-16 | #430 | invariant-counted-differently | 削除依頼の「最後の園長」はアカウントが有効な園長だけを数えたのに、退園と役割変更は所属だけで数え、手続き中の園長しか残らない退園を通した（thermos のバグ担当と Opus のレビュー）。退園・役割変更・消去の直前の3か所で、アカウントが有効な園長だけを数えるようにした | 記録 |
| 2026-12-16 | #430 | unclassified-user-column | 30日後の消去が消す表を手書きで並べ、利用者を指す列が増えても漏れに気づけなかった（thermos の保守性担当のレビュー）。ACCOUNT_PURGE_COVERAGE で全列の扱いを決め、schema の列と一致しないと落ちる試験を足した | ルール化 #430 |
| 2026-12-16 | #430 | untested-branch | 消去の試験が restrict の表・本人宛ての招待・5分と一覧の期限の境界・手続き中の園長を数えない分岐を通していなかった（thermos と Opus のレビュー）。account-deletion.test.mjs に足した | ルール化 HIRANO-717 |
| 2026-12-16 | #430 | duplicated-ast-helpers | POST の組み立てと拒否コードの読み取りを consent から借りて写した（thermos の保守性担当のレビュー）。api-mutation.ts に移し、consent・feedback・削除で共有した（HIRANO-729 の検査で見つかるのは拒否コードの読み取り。POST の組み立ては見つからない） | ルール化 HIRANO-729 |
| 2026-12-16 | #430 | docs-claims-unverified-behavior | PR 本文が「メンバー一覧を返さない」「同じ key の再送で同じ依頼を返す」と書いたが、/organizations/{id}/members は除外しておらず、再送は実際の経路では 401 だった（Opus のレビュー）。一覧の除外と、取消用のログインからの再送で同じ依頼を返す実装と試験を足した | ルール化待ち HIRANO-724 |
| 2026-12-16 | #430 | conflated-state-kinds | 取消画面の状態が任意の failed フラグと request を持たない cancelling を混ぜ、取り消し中に期限の文が消えた（thermos の保守性担当のレビュー）。request を持つ状態を pending・cancelling・cancel_failed に分けた | ルール化待ち HIRANO-821 |
| 2026-12-16 | HIRANO-630 | duplicated-ast-helpers | KPI の運用 CLI が、bootstrap-owner の引数の解析・wrangler の設定読み・remote の確認・D1 の開き方を写した（thermos の保守性担当のレビュー）。scripts/d1-operator.mjs に移し、2つの CLI で共有した（文の並びが違う書き直しなので、HIRANO-729 の検査では見つからない） | ルール化 HIRANO-729 |
| 2026-12-16 | HIRANO-630 | untested-branch | クリップボードへの書き込みに失敗したとき、画像の成果物のコピー、7日の窓が閉じる時刻ちょうどの分岐を試していなかった（Opus のレビュー）。geki-draft-body と artifact-usage-kpi の試験に足した | ルール化 HIRANO-717 |
| 2026-12-16 | HIRANO-630 | metric-denominator-mismatch | 再利用率の分母に、コピー・保存・共有の操作がない画像の成果物を入れ、率が実際より低く出た（thermos のバグ担当と Opus のレビュー）。再利用率は文章の App だけで数え、画像は利用園数だけに入れた | 記録 |
| 2026-12-16 | HIRANO-630 | audit-result-overloaded | テスト園の印の監査で result 列に test・production を入れ、成功・失敗の列の意味を変えた（thermos の保守性担当のレビュー）。result は success にし、印を付ける・外すを action で分けた | 記録 |
| 2026-12-16 | HIRANO-630 | unrelated-version-bump | テスト園の印で organization_states.version を進め、園の状態を読む画面や処理の楽観ロックを無関係に失敗させうる形だった（Opus のレビュー）。印は is_test だけを条件つきで書き、version は進めない | 記録 |
| 2026-12-16 | #432 | intake-only-permission | 外部AI送信の許可を受付のときだけ確かめ、受付済みの Run は許可を取り消した後も Provider へ送っていた（thermos のバグ担当と Opus のレビュー）。dispatch の直前に確かめ直し、無ければ送らずに予約を戻す試験を足した | 記録 |
| 2026-12-16 | #432 | status-only-error-mapping | 受付の 403 EXTERNAL_AI_CONSENT_REQUIRED を本文の code を見ずに園の権限の拒否として扱い、入力を消していた（thermos のバグ担当のレビュー）。拒否の表を status・code・message の組で引くようにした | ルール化 HIRANO-748 |
| 2026-12-16 | #432 | gate-hides-saved-result | 許可がないと作成画面を丸ごと隠したため、保存済みの結果も開けなくなった（Opus のレビュー）。runId があるときは許可の説明と一緒に結果の画面を出す | 記録 |
| 2026-12-16 | #432 | closed-enum-list-parse | 同意の一覧を、知らない目的の記録が1件あると全体を壊れた応答として捨てる読み方にしていた（Opus のレビュー）。知らない目的は読み飛ばす parseConsentListResponse にした | 記録 |
| 2026-12-16 | #432 | docs-claims-unverified-behavior | 許可の画面に「この画面の結果をつくるためだけに使います」と書いたが、許可はすべての作成画面に共通だった（Opus のレビュー）。共通である旨の文に直した | ルール化待ち HIRANO-724 |
| 2026-12-16 | #432 | duplicated-ast-helpers | 有効な外部AI送信の許可の判定を API と contracts に別々に書いていた（thermos の保守性担当のレビュー）。currentExternalAiConsent に一本化した（片方が SQL なので、HIRANO-729 の検査では見つからない） | ルール化 HIRANO-729 |
| 2026-12-16 | #432 | conflated-state-kinds | 設定の許可カードが confirming・withdrawing・failed の真偽値を並べ、ありえない組を作れた（thermos の保守性担当のレビュー）。WithdrawState の判別共用体にした | ルール化待ち HIRANO-821 |
| 2026-12-16 | #432 | dead-end-state | 許可の確認中に Session が切れると読み込み中のまま止まり、読めなかったときに再試行の手段がなかった（thermos のバグ担当のレビュー）。読めない状態に移し、もう一度確認するボタンを足した | 記録 |
| 2026-12-16 | #432 | unannounced-state-change | 許可した後にボタンが消えて読み上げが途切れ、新しいタブで開くリンクにその旨がなかった（Opus のレビュー）。記録したことを role=status で知らせ、リンクに（新しいタブで開きます）を足した | 記録 |
| 2026-12-16 | #432 | withdraw-misses-old-version | 設定画面が今の版の許可だけを表示し、古い版の取り消していない許可を取り消せなかった（Opus のレビュー）。有効な許可を版によらず表示して取り消せるようにした | 記録 |
| 2026-12-16 | #432 | dual-option-spelling | verify-app の seed が externalAi と external-ai の2つの綴りを受け、判定用の SQL 関数を不要に export していた（thermos の保守性担当のレビュー）。CLI は --without-external-ai だけにし、export をやめた | 記録 |
| 2026-12-16 | #432 | untested-branch | 再生成の経路で許可がないときの 403 を試験しておらず、受付の試験も1つに詰め込んでいた（Opus のレビュー）。再生成の試験を足し、受付の試験を場合ごとに分けた | ルール化 HIRANO-717 |
| 2026-12-16 | #432 | undocumented-check-order | 許可の判定と機能停止・同じキーの再送の判定の順番が契約に書かれていなかった（Opus のレビュー）。04 の createFormRun に順番と dispatch 前の再確認を書いた | 記録 |
| 2026-12-16 | HIRANO-630 | floor-not-raised | 試験を約18件足したのに test-floor.json の api・db・root の下限を上げていなかった（thermos の最終レビュー）。verify の後に --raise で上げた | 文章のみ: 下限の上げ忘れは試験を消したときの検出が遅れるだけで、足した試験は動いている。PR ごとに下限を自動で上げるか main で上げるかは CI 運用の判断が要り、この PR の範囲で決められない |
| 2026-12-16 | HIRANO-630 | merge-marker-committed | main を取り込んだ merge で、mistakes.md の競合マーカーを消さずにコミットした（thermos と Opus の最終レビュー）。マーカーを消し、両側の行を残した | 記録 |
| 2026-12-16 | HIRANO-630 | docs-claims-unverified-behavior | 文書が「元の書き込みが成功して記録だけ抜けることはない」と書いたが、記録の文は条件つきで、結果が読めないときは0行になる（thermos と Opus の最終レビュー）。条件を書き直した | ルール化待ち HIRANO-724 |
| 2026-12-16 | HIRANO-656 | copy-change-missed-references | 規約・ポリシーを差し替えたのに、検証手順書 auth.md に「（仮の文書と版）」が残った（thermos の自己レビュー） | ルール化 HIRANO-747 |
| 2026-12-16 | HIRANO-656 | unfocusable-scroll-region | 横にスクロールする表の囲みがキーボードでフォーカスできず名前もなかった（Opus のレビュー）。role=region・aria-label・tabIndex を付けた | 記録 |
| 2026-12-16 | HIRANO-656 | selector-specificity-override | 文書の前文と施行日がカード直下の p を薄くする既存の規則に負け、各条の本文と色がそろわなかった（Opus と thermos のレビュー）。前文を囲みに入れて既存の規則から外した | 記録 |
| 2026-12-16 | HIRANO-656 | borrowed-label-constant | 役割の呼び名に共有範囲の表示名（SHARE_VISIBILITY_LABELS.administrators）を借りていた（thermos の自己レビュー）。役割の箇所は MANAGER_ROLES_LABEL にした | 一回限り |
| 2026-12-16 | #426 | partial-state-copy | 復旧後の再適用で、保持期間の短縮は方針の行だけを写して会話の期限の書き換えを写さず、期限切れの会話が読める状態に戻した。ファイル削除も受付と private_files の revision を揃えず purge が照合できなかった（thermos の2本と Opus のレビュー）。短縮は pending としてアプリの適用に任せ、revision を揃え、どちらも試験で確かめた | 記録 |
| 2026-12-16 | #426 | unclassified-user-column | 役割の降格・機能の利用停止・2段階認証の有効化を「戻したまま」に分類し、復旧後の再適用から漏らした（thermos の2本と Opus のレビュー）。規則を足し、全表を規則か理由つきの「戻したまま」に分ける試験にした。#430 と同じ型 | ルール化 #426 |
| 2026-12-16 | #426 | dropped-after-incident | 事故時刻より後の取り消しを一覧も出さずに捨て、退園者が戻る状態を「取り消しは保たれる」と案内した（Opus のレビュー）。事故後の取り消しを確認用ファイルに出し、確かめたら当てる手順にした | 記録 |
| 2026-12-16 | #426 | duplicated-ast-helpers | SQL の値を文字列にする関数を復旧の2つのスクリプトに写した（thermos の保守性担当）。scripts/sql-literal.mjs に1つにまとめた | ルール化 HIRANO-729 |
| 2026-12-16 | #426 | docs-claims-unverified-behavior | 復旧手順に「削除したファイルは取消期間の後の purge で消える」と書いたが、purge を呼ぶ処理が本番のコードにない（Opus のレビュー）。docs に現状を書き、後続にした | 文章のみ: 文書の主張が実装と合うかは機械で判定できない。呼び出しの有無を確かめた記述に直した |
| 2026-12-17 | #426 | untested-branch | 退会の申し込みの再適用だけを足し、T〜I の退会の取り消しを拾わなかったため、戻した D1 で本人が取り消したアカウントを毎時の消去が消すおそれがあった（Opus のレビュー）。取り消しの規則と、取り消し・再申し込み・最後のオーナーの試験を足した | ルール化 HIRANO-717 |
| 2026-12-17 | #426 | invariant-counted-differently | 退会の再適用で、アプリが受付時に確かめる「ほかに有効なオーナーがいる」を戻した D1 で確かめず、オーナーのいない園を作りえた（Opus のレビュー）。アプリと同じ条件で確かめ、当てはまれば確認用に回した | 文章のみ: どの不変条件を別の経路で数え直すべきかは業務の判断が要り、静的に見つけられない。新しい経路はアプリの条件を写した試験で確かめる |
| 2026-12-17 | #426 | docs-claims-unverified-behavior | 「保持期限切れの AI の入力は毎時の定時処理がまた消す」と書いたが、その処理は定時処理につながっていなかった（Opus のレビュー）。未接続と書き直した | ルール化待ち HIRANO-724 |
| 2026-12-17 | HIRANO-641 | guard-misses-equivalent-forms | Release の守りが capacitor.config.json を行単位の grep で調べ、url を最後に置いた allowNavigation つきの server や plugins 側の url で通った（Opus のレビュー）。JSON として読んで server 全体を完全一致で比べ、悪例を試験に足した | ルール化 HIRANO-641 |
| 2026-12-17 | HIRANO-641 | absent-config-passes | 同期していない clone では capacitor.config.json が無く、Release の守りが素通りした（Opus のレビュー）。無ければ失敗させ、試験を足した | 記録 |
| 2026-12-17 | HIRANO-641 | weakened-release-guard | Release の守りを緩めて開発環境を読む build を通し、外部配布での取り違えを手順書の目視に任せた（thermos の2本と Opus のレビュー）。専用の TestFlightInternal 構成に分け、Release は server を拒否したままにした | 記録 |
| 2026-12-17 | #439 | duplicated-ast-helpers | 一時追加枠が有効かの SQL 述語を5か所、原価の割合計算を3か所、運営操作の流れ（確認・書込・監査・拒否理由）を停止・再開と一時追加枠で別々に書いていた（thermos の保守性担当）。述語と計算を quota-grants/store.ts に、運営操作を runOperatorChange に一本化した（HIRANO-729 の検査で見つかるのは有無を調べる関数の写し。SQL の述語・割合の計算・操作の流れは見つからない） | ルール化 HIRANO-729 |
| 2026-12-17 | #439 | invariant-counted-differently | 照合がその月に重なった一時追加枠の合計を上限に足し、受付の判定（その時点で有効な枠）より緩く本当の上限超えを見逃しえた（thermos と Opus のレビュー）。同時に有効だった合計の最大値に直し、試験を足した | 文章のみ: どの不変条件を別の経路で数え直すべきかは業務の判断が要り、静的に見つけられない。新しい経路はアプリの条件を写した試験で確かめる |
| 2026-12-17 | #439 | thin-change-record | 一時追加枠の付与・取消の監査に枠の ID・回数・期限がなく、同じ App の2件のどちらを取り消したか監査だけで追えなかった（thermos と Opus のレビュー）。監査に列を足し、CHECK で必須にした | 記録 |
| 2026-12-17 | #439 | untested-branch | 月をまたぐ枠、期限の最後の瞬間、運営者以外の取消、書き込みの直前に運営者でなくなった場合を試験していなかった（Opus のレビュー）。試験を足した | ルール化 HIRANO-717 |
| 2026-12-17 | #439 | irreversible-without-confirm | 一時追加枠の「取り消す」が確認なしで即座に取り消し、付ける理由の欄を取消の理由に使っていた（thermos と Opus のレビュー）。確認の段階と取消専用の理由欄を足した | 記録 |
| 2026-12-17 | #439 | frozen-now-in-form | 期限の日付の範囲と事前検証を画面を開いた時刻で計算し、日付をまたぐとサーバーの判定と食い違った（thermos と Opus のレビュー）。操作した時刻で計算するようにした | 記録 |
| 2026-12-17 | #439 | inactive-target-accepted | 停止中・削除手続き中の園にも一時追加枠を付けられた（Opus のレビュー）。有効な園だけに付け、409 を返す試験を足した | 記録 |
| 2026-12-17 | #439 | refusal-status-drift | 確認の後に運営者から外れると、運営者以外と同じ 404 ではなく 503 を返した（thermos のバグ担当）。共通の運営操作で運営者でなくなったことを判定し 404 にした | 記録 |
| 2026-12-17 | #441 | retry-offered-for-permanent-rejection | 再生成で元の結果が見つからない 404 まで「入力を保ってもう一度生成」にし、押し直しても同じ 404 が続くのに再生成を案内していた（thermos と Opus のレビュー）。再生成の not_found は従来の扱いに戻し、分類の試験を足した | 記録 |
| 2026-12-17 | #441 | unchecked-type-guard | 入力を保つ拒否の型ガードを `ReadonlySet<string>` の has で書き、種類が増えても検査で気づけなかった（thermos のレビュー）。全種類を satisfies で網羅させた表に変えた | 記録 |
| 2026-12-17 | #441 | untested-branch | 3画面の受付拒否を初回の生成だけで確かめ、再生成で前の結果を保つ分岐に試験がなかった（Opus のレビュー）。drive シナリオに再生成の 400 を足した | ルール化 HIRANO-717 |
| 2026-12-17 | HIRANO-755 | guard-misses-equivalent-forms | ナビのアイコンの線の検査が svg 要素の stroke-width だけ、直した後も path だけを見て、ほかの図形や path 側で変えた線を見逃す（Opus のレビューと thermos）。線を持つ図形すべてを、表示の倍率と vector-effect を入れた値で測るようにした | 文章のみ: drive の測り方の網羅は対象の部品ごとに判断が要る。図形の種類をまとめた定数で測る形にそろえた |
| 2026-12-17 | HIRANO-755 | rule-message-misdirects | フォーカスの輪郭が出ないときに「輪郭がバーの外へ Infinity px 出る」と別の原因を示す失敗文になる（Opus のレビュー）。輪郭が出ないことと外へ出ることを別の検査に分けた | 文章のみ: 文言が原因を正しく言い当てているかは判断が要り、機械で確かめられない。分岐ごとに別の expect にした |
| 2026-12-17 | HIRANO-758 | untested-branch | ナビのピルを motion にしたとき、reduced-motion で位置を動かさない分岐を確かめる試験がなく、CSS の reduced-motion の検査も外れた（Opus のレビュー）。開始の状態を純粋な関数 navPillStart にして単体試験を足した | ルール化 HIRANO-717 |
| 2026-12-17 | HIRANO-758 | main-thread-animation | motion の x で位置を動かし、WAAPI でなく毎フレームの JS で描いていた（Opus のレビュー）。transform の文字列で動かし、drive で getAnimations に transform の動きがあることを確かめた | 記録 |
| 2026-12-17 | HIRANO-722 | vacuous-test | 履歴 router の「他園の行が混ざる」の試験が、必須項目を欠いた行を渡したため形の検査で 503 になり、園の照合を消しても通った（thermos の保守性担当と Opus のレビュー）。正しい形の行の園だけを替え、照合を消すと失敗し戻すと通ることを確認した。修正前に失敗・修正後に通過を確認 | 文章のみ: 何を守る試験かは試験ごとの判断が要り、静的に判定できない。変異で落ちることを PR で確かめる |
| 2026-12-17 | HIRANO-722 | requirements-checksum-missed | 要件の04と09を変えたのに SHA256SUMS.txt を作り直さなかった（thermos のバグ担当と Opus のレビュー）。`pnpm verify` の要件チェックサム試験で失敗する | 一回限り |
| 2026-12-17 | HIRANO-722 | mixed-error-table | 履歴一覧のエラーコードを Run 詳細・取消の RUN_ERROR_MESSAGES に足し、履歴 router が Run 用のコードも型で受け付けた（thermos の保守性担当）。HISTORY_ERROR_MESSAGES に分けた | 記録 |
| 2026-12-17 | HIRANO-740 | accent-text-surface-unchecked | 主色を文字に使う箇所（招待カードのリンク）があるのに、試験は主色の文字が 4.5:1 に届かない面（surface-soft・accent-weak）を見ておらず、使い方の側の制約もなかった（thermos 両担当と Opus のレビュー）。リンクを文字用の --app-link に変えた | 記録 |
| 2026-12-17 | HIRANO-760 | token-role-mismatch | 明るいテーマだけが対象なのに、ダークのメール返信の地の色を文字用の --color-accent-ink の参照に変え、文字のための調整がアイコンの地に波及する形にした（Opus のレビュー）。ダークは元の値に戻した | 記録 |
| 2026-12-17 | HIRANO-760 | version-pinned-check | 主色を変えると追随するかの試験が、今の主色の値を文字列で置き換えており、主色を変えると空振りする形だった（thermos 両担当と Opus のレビュー）。宣言を正規表現で置き換え、置き換え先があることも検査した | 文章のみ: どの値を試験に固定するかは試験ごとの判断が要り、静的に判定できない |
| 2026-12-17 | HIRANO-741 | route-unrouted-in-flight | drive で生成の受付（POST）を page.route で保留し、202 を受けた直後に page.unroute していた。遅い CI でだけ、画面が 202 を受け取れず「実行状況を確認しています」のまま60秒止まった（CI の失敗時の記録で URL に runId が入らないことを確認）。保留の解除と route の取り外しを分け（support/held-acceptance.mjs の release と dispose）、取り外しは画面が結果を出した後にした。compose-motion の既存の同じ書き方も直した | 記録 |
| 2026-12-17 | HIRANO-761 | hang-without-timeout | #447 で drive シナリオ staff-navigation が waitForResponse で受けた園一覧の応答の finished() を待つ形になり、時間切れがないため、#451 の main の CI で再実行を含め2回 Drive (1/2) が13分で打ち切られた（CI。#453 では通過しており、タイミング次第）。Response.finished() は requestfinished でだけ解決し、取得が本文の途中で中断されると来ないのが最も有力な原因。requestfinished を waitForEvent で待つ形にし、drive-response-body の検査で止めた。検査が止めるのは drive シナリオの応答の finished() だけで、#412 の種類の待ちは捕まえない（直す前のシナリオで検査が失敗、直した後に通過を確認） | ルール化 HIRANO-761 |
| 2026-12-17 | HIRANO-721 | shipped-list-as-fixture | 既知の失敗を読み飛ばす経路の試験が本番の api-fuzz-known.json を読んでおり、直して一覧が空になると何も確かめない試験になった（thermos の保守性担当と Opus のレビュー）。試験の中で作った既知行を渡し、読み飛ばしを壊すと落ちることを確認した | 記録 |
| 2026-12-17 | HIRANO-746 | float-percent-floor | 残りの割合を `Math.floor(remaining / limit * 100)` で出し、浮動小数の誤差で 29/100 が「28%」になっていた。整数の額から `Math.floor(remaining * 100 / limit)` で計算し、誤る値を表の試験に足した（Opus レビュー） | 記録 |
| 2026-12-17 | HIRANO-746 | color-only-state | 残り2割以下の注意を弧の色だけで伝え、ライトの通常色と注意色の明度比が 1.06 で見分けにくかった。見出しを「残りわずか」に替えて文字でも伝えた（thermo-nuclear と Opus レビュー） | 記録 |
| 2026-12-17 | HIRANO-746 | display-threshold-mismatch | 注意の印を丸める前の割合で決め、表示は切り捨てた値のため、同じ「20%」で色が付くときと付かないときがあった。表示する割合で判定し、201/1000 などを試験に足した（保守性と thermo-nuclear レビュー） | 記録 |
| 2026-12-17 | HIRANO-764 | network-completion-wait | HIRANO-761 で drive シナリオ staff-navigation の園一覧の完了待ちを waitForEvent("requestfinished") にしたが、CI では画面が本文を読み終えて使った取得でも Chromium が requestfailed（net::ERR_ABORTED）を出して requestfinished が来ず（調査用 #461 の CI の記録。前後に AbortController.abort() の呼び出しはなく、仕組みは未特定。761 の「本文の途中での中断」という見立てもこれで改めた）、#458・#460・#461 の Drive (1/2) が30秒の時間切れで落ちた。待ちをナビの aria-busy="false"（初回の取得と取り直しで loading の間だけ true）に替え、drive-response-body の検査で waitForEvent("requestfinished") を止めた（直す前のシナリオで検査が失敗、直した後に通過を確認） | ルール化 HIRANO-764 |
| 2026-12-17 | HIRANO-762 | animation-finished-reject | drive シナリオ shell-navigation-pill が共通の settleMotion を使わず、document.getAnimations() の finished を catch なしで Promise.all に渡す独自の settle を持っていたため、途中で取り消されたアニメーションの AbortError で撮り直しが落ちた（CI）。共通の settleMotion に寄せ、settleMotion は取り消しの後に始まった動きも数え直して待つようにした。シナリオで finished を直接待つのを tests/drive-scenario-guards.test.mjs で止めた（直す前のシナリオで検査が失敗、直した後に通過を確認。実 Chromium でも直す前の settle が同じ AbortError で失敗、settleMotion が通過） | ルール化 HIRANO-762 |
| 2026-12-17 | HIRANO-762 | cross-process-sqlite-write | drive の seed が別プロセスの wrangler d1 execute --local で、起動中の API と同じローカル D1 の SQLite を書いていたため、書き込みが重なると待たずに SQLITE_BUSY で落ちた（CI）。seed を run ごとのトークンで守った API の D1 窓口経由にし、drive の D1 を書くプロセスを API の1つにした。drive のコードに d1 execute が戻るのを tests/drive-scenario-guards.test.mjs で止めた（直す前の verify-app.mjs で検査が失敗、直した後に通過を確認） | ルール化 HIRANO-762 |
| 2026-12-17 | HIRANO-708 | guard-misses-equivalent-forms | useRef の目印の検査が、書き込みより後ろのどこかに戻す finally があれば通し、間の早期 return・例外・分岐の経路と、条件付きで戻す finally、関係のない Promise の .finally、同じ名前の別の変数、許容した目印への新しい書き込みを見逃した（thermos の2本と Opus のレビュー）。変えた直後の try/finally を求め、名前でなく宣言で照合し、許容を件数にした | 文章のみ: HIRANO-737 の一式は harness の禁止ルールだけを試す。専用の検査は見る書き方が検査ごとに違い、一式にできない。検査が見る形と見ない形を悪例と docs/verification.md に書く |
| 2026-12-17 | HIRANO-708 | duplicated-ast-helpers | 目印の検査で、scripts/typescript-ast.mjs の walk・calleeName と同じ処理を試験ファイルに書き直した（thermos のコード品質担当）。共有の関数を使い、型の包みを外す処理を共有側に置いた（ルートの試験は対象外なので、HIRANO-729 の検査では見つからない） | ルール化 HIRANO-729 |
| 2026-12-18 | HIRANO-770 | vacuous-test | mailto の試験が件名と本文を URL.searchParams で読み、+ を空白に戻すため、空白を + にする符号化でも通った（Opus のレビュー役）。手で ? と & を分けて decodeURIComponent で読み、ASCII だけで + を含まないことも確かめた。修正前に失敗・修正後に通過を確認 | ルール化待ち HIRANO-767 |
| 2026-12-18 | HIRANO-770 | literal-path-for-feature-map | リンク先の /support を定数 SUPPORT_PATH にしたため、文字列だけを拾う feature-map の生成からリンク先が抜けた（thermos のコード品質担当）。既存の画面と同じく文字列で書いた | 記録 |
| 2026-12-18 | HIRANO-672 | build-output-skew | 合成モードの AI 設定を apps/api の dist から作る一方、Worker は wrangler が src から組むため、dist が古いと設定全体が不正になり AI が黙って閉じる（thermos 2本と Opus の共通 Medium）。launch で apps/api を tsc -b してから読み、関数がなければ止める形に直した | 記録 |
| 2026-12-18 | HIRANO-672 | conflated-state-kinds | readAiWorkerRuntime が AI の env の「未設定」と「不正」を undefined 1つに潰し、呼び出し側が env を見直して区別を作り直していた（thermos 保守性 M3） | ルール化待ち HIRANO-821 |
| 2026-12-18 | HIRANO-672 | implicit-numeric-coupling | 合成 Provider の原価見積もり（domain の 1）と予約原価（transport の 100）が別の層に数字で置かれ、見積もりを上げると合成モードが黙って閉じる（thermos 保守性 M2）。予約と上限を見積もりから作る形にして domain へ寄せた | 記録 |
| 2026-12-18 | HIRANO-672 | untested-branch | 合成モードの env そのもので受付から完了まで通す試験がなく、別の値の設定でしか通していなかった（Opus M2） | ルール化 HIRANO-717 |
| 2026-12-18 | HIRANO-776 | docs-claims-unverified-behavior | App Store の掲載情報の下書きで、招待の宛先の根拠を使っていない Better Auth の invitation 表にし、Claude の Provider がない根拠に claude を含む定数を挙げた（Opus のレビュー）。実際に使う表と WORKER_PROVIDERS に直した | ルール化待ち HIRANO-724 |
| 2026-12-18 | HIRANO-776 | untested-branch | 画面写真の撮影の入口で、シナリオの失敗・枚数の超過・証跡の特定の分岐に試験がなかった（Opus と thermos のレビュー）。行を組み立てる部分を関数に分けて試験した | ルール化 HIRANO-717 |
| 2026-12-18 | HIRANO-776 | guard-misses-equivalent-forms | 画面写真のメールアドレスの検査が body の innerText だけを見て入力欄の値を見逃し、日本語が続くとドメインを取り違えた（thermos と Opus のレビュー）。入力欄の値を足し、ASCII だけで拾うようにした | 文章のみ: HIRANO-737 の一式は harness の禁止ルールだけを試す。専用の検査は見る書き方が検査ごとに違い、一式にできない。検査が見る形と見ない形を悪例と docs/app-store-listing.md に書く |
| 2026-12-18 | HIRANO-776 | scenario-outside-suite | 画面写真のシナリオを scenarios の外に置き、CI の drive で一度も回らなかった（thermos のコード品質担当）。scenarios に移して suite でも回す | 記録 |
| 2026-12-18 | HIRANO-776 | lenient-cli-args | 撮影の入口が知らない引数と位置引数を黙って無視し、打ち間違いでも両方の端末を撮り始めた（thermos と Opus のレビュー）。node:util の parseArgs を strict で使う | 記録 |
| 2026-12-18 | HIRANO-774 | checker-skips-unparsed-lines | 確認表の検査が、ID が全角ハイフンや小文字の行、列の足りない行、2つ目以降の表の見出し、節の外の手順を黙って読み飛ばした（Opus と thermos のレビュー） | 文章のみ: 表の書式は文書ごとに違い、共通の検査にできない。新しい表の検査は、読めない行を失敗にする試験を置く |
| 2026-12-18 | HIRANO-774 | docs-claims-unverified-behavior | 確認表に、読まずに書いた手順と状態があった（毎時のバックアップ、bootstrap-owner の --remote 抜け、本番 migration 0036 の抜け）（Opus のレビュー） | ルール化待ち HIRANO-724 |
| 2026-12-18 | HIRANO-774 | unconfined-repo-path | 証跡のパスに `..` やディレクトリを書いても、存在すれば済として通った（thermos のレビュー） | 記録 |
| 2026-12-18 | HIRANO-774 | coverage-counts-excluded | Test ID の網羅を、対象外の行だけでも満たせた（Opus のレビュー） | 記録 |
| 2026-12-18 | HIRANO-774 | unrefreshed-evidence-after-merge | main を取り込んだ後に、先に入った PR #464 で済になった行を未のまま残した（Opus のレビュー） | 記録 |
| 2026-12-18 | HIRANO-774 | vacuous-test | 確認表の検査の試験に、どの入力でも通る主張が1つあった。変異（対象外の網羅の除外、コードフェンスの読み飛ばし、`..` の拒否を消す）で修正前に失敗・修正後に通過を確認（thermos のレビュー） | ルール化待ち HIRANO-767 |
| 2026-12-18 | HIRANO-769 | heterogeneous-literal | Swift の辞書リテラルに String と [String: String] を混ぜ、型注釈なしで Any の引数へ渡していた（Opus のレビュー。クラウドに Swift がなくコンパイルで気づけない）。[String: Any] を明示した | 記録 |
| 2026-12-18 | HIRANO-769 | keychain-token-overwritten-clear | Session 確認の signed_out とログアウトで、Keychain の「今の」Token を無条件に消し、要求の途中で別のログインが保存した Token まで消えた。一時的な読み取り失敗でも消していた（Opus と thermos のバグ担当）。要求に使った Token のときだけ1つの lock の中で消し、読めないときは消さない形にして XCTest を足した | 記録 |
| 2026-12-18 | HIRANO-769 | task-registered-after-start | plugin が Task を作ってから要求 ID を登録し、すぐ終わる要求の登録が残った（Opus のレビュー）。先に予約してから Task を始める形にした | 記録 |
| 2026-12-18 | HIRANO-769 | response-cap-below-web | iOS の応答上限（256KiB）を Web の上限（512KiB）より小さくし、大きい AI 結果と下書きが iOS だけで失敗しえた（thermos のバグ担当）。Web と同じ定数にそろえた | 記録 |
| 2026-12-18 | HIRANO-769 | overlapping-pattern-alternatives | raw-fetch に足した選択肢が従来の6つを含み、使われない選択肢が残った（thermos の保守性担当が例で確かめた）。2つに縮め、例の判定が変わらないことを確認した | 記録 |
| 2026-12-19 | HIRANO-772 | row-failure-aborts-report | drive matrix が1行のブラウザ起動の失敗（WebKit 未導入など）で残りの行と表の書き出しを止め、表の「失敗の行」は起こらない状態のための表示になっていた（thermos 両担当と Opus のレビュー）。行ごとに失敗を記録して表を必ず書き、WebKit のない環境で2行が失敗の行、Android の行が成功で残ることを実行で確認 | 記録 |
| 2026-12-19 | HIRANO-772 | hang-without-timeout | platform-main-flow で画像の読み込みを page.evaluate の中の load だけで待ち、error では解決せず時間切れもなかった（thermos のバグ担当のレビュー）。waitForFunction に時間切れを付けて待つ形にした | 文章のみ: evaluate の中の Promise が必ず解決するかは中身の非同期処理しだいで、静的に判定しにくい |
| 2026-12-19 | HIRANO-772 | unsynchronized-navigation | ログアウトの応答200を受けた直後に page.goto し、画面のログアウト後の後片付け（端末の下書きの消去と「ログアウトしました。」）を待っていなかった（thermos のバグ担当と Opus のレビュー） | 文章のみ: 操作の後にどの画面の状態を待てば完了かは画面ごとに違い、静的に判定できない |
| 2026-12-19 | HIRANO-772 | docs-claims-unverified-behavior | リリースマトリクスの表で、確かめていない WebKit の行に日付が入り、Chromium の行は手元の版と CI の確かめ方が混ざっていた（Opus のレビュー）。CI の値に直し、自動の行の結果が「成功」か「失敗（HIRANO-N）」であることを試験で確かめる | ルール化待ち HIRANO-724 |
| 2026-12-19 | HIRANO-773 | untested-branch | ログインの送信で APP_UPDATE_REQUIRED を受ける分岐に試験がなかった（Opus のレビュー）。drive の ios-update-required でフォームを開いた後に古い版で送る手順を足した | ルール化 HIRANO-717 |
| 2026-12-19 | HIRANO-773 | status-only-error-mapping | ログインの送信が状態コードを見ずに code だけで更新の要否を決め、Session の確認（403 のときだけ）と食い違っていた（Opus のレビュー）。contracts の isAppUpdateRequired を両方から使う | ルール化 HIRANO-748 |
| 2026-12-19 | HIRANO-773 | unshared-message-constant | 更新の案内の文を contracts の定数と画面に別々に書き、文がずれていた（Opus のレビュー）。画面は APP_UPDATE_REQUIRED_MESSAGE を使う | 記録 |
| 2026-12-19 | HIRANO-773 | unreachable-union-member | 登録画面の RegisterPanel に、先に分岐して届かない update_required を足し、switch がその値で undefined を返す形になっていた（Opus のレビュー）。分岐を registerPanelFor の前に移し、型から外した。2026-12-28 に main の maintenance と同じ「panel の1種類にして Register が先に返す」形へ戻し、全部の値を扱う switch にした | 記録 |
| 2026-12-19 | HIRANO-763 | untested-branch | 再生成の読めない本文の試験が不正な JSON・不正な UTF-8・上限超過だけで、本文なし・空の本文と、本番の readJson の配線を通す経路を試していなかった（Opus と thermos のレビュー）。表に2件足し、deploy する Worker で同じ拒否を確かめる試験を足した | ルール化 HIRANO-717 |
| 2026-12-19 | HIRANO-763 | promise-catch-misses-sync-throw | 再生成の本文読み取りを `.catch(() => null)` で受けたため、注入した readJson が同期的に投げると外側の catch で 503 になった（thermos のバグ担当）。初回受付と同じ try で受ける関数に寄せ、同期的に投げる readJson で 400 になる試験を足した | 一回限り |
| 2026-12-19 | HIRANO-711 | motion-replays-on-reorder | ホームのカードの並べ替えの動きを並びの変化だけで起こし、お気に入りの読み込み完了でも本人の操作なしにカードが滑った（thermos のバグ担当と Opus のレビュー）。お気に入りが ready になるまで layout を外し、再読み込みで1フレームも動かないことを drive で確かめた | ルール化 HIRANO-787 |
| 2026-12-19 | HIRANO-711 | parallel-label-tables | 最近のAI結果の札の色を、AI結果の一覧の文言の表と別の分岐で決め、状態の文言と色が2か所に分かれた（thermos のコード品質担当）。文言と色を1つの表 runStateChip にまとめた | 記録 |
| 2026-12-19 | HIRANO-711 | unverified-server-order | 最近のAI結果を API の先頭3件と決め、サーバーがピン留めを先に返すことを確かめていなかった（Opus のレビュー）。更新日時の新しい順に並べ直し、古いピン留めを入れた試験と drive で確かめた | 記録 |
| 2026-12-19 | HIRANO-711 | collapsed-error-reasons | 最近のAI結果の取得失敗を理由によらず1つの文と再取得ボタンにまとめ、見られない園（403）にもやり直しを出した（thermos のバグ担当）。一覧と同じ historyErrorTitle・canRetryHistory を使った | 記録 |
| 2026-12-19 | HIRANO-711 | untested-branch | カードの押せる・押せない、告知の色、取得失敗の理由ごとの表示の分岐に単体試験がなかった（Opus のレビュー）。homeAppAction・HOME_AI_NOTICE_TONE・homeRecentRunsView の試験を足した | ルール化 HIRANO-717 |
| 2026-12-19 | HIRANO-711 | indistinct-disabled-state | 押せないAppのカードの面が開けるカードとほぼ同じ色で、見分けが色だけだった（Opus のレビュー）。破線の輪郭を足し、drive で輪郭の有無を確かめた | 記録 |
| 2026-12-19 | HIRANO-596 | copy-assumes-context | メール返信の「保持している編集」の説明が、手動編集のリンクを出さないときも「生成前の手動編集へ戻れます」と言い、後から作った結果へ戻るときも「以前の結果」と言っていた（Opus と thermos のレビュー）。戻る先の種類を型の3値にし、説明文をその値から作る | 文章のみ: 文言が成り立つ状態かは判断が要り機械化できない。戻る先の種類を型で表し、種類ごとの文言を試験で固定した |
| 2026-12-19 | HIRANO-596 | vacuous-test | 戻る先の番号の試験が、期待値を実装と同じ indexOf + 1 で計算しており、番号の付け方を誤っても通っていた（thermos のレビュー）。期待値をリテラルにし、実装を index に変えると落ちることを確かめた。修正前に失敗・修正後に通過を確認 | ルール化待ち HIRANO-767 |
| 2026-12-19 | HIRANO-716 | restarted-keyframes | 画面のつなぎの間だけ本文の薄く出る動きを `animation: none` で止めたため、つなぎが終わって名前が戻った時に動きが最初から始まり、本文が一度消えて出直した（thermos のバグ担当）。長さ 0 で終わらせる形に替え、つなぎの後の透明度が 1 のままかを drive で確かめた（元の形で失敗、直した形で成功） | 記録 |
| 2026-12-19 | HIRANO-716 | uncleared-shared-memory | 画面をまたいで覚えたログイン状態を、ログアウトを始めた時とログイン画面の片付けで消さず、覚えた状態で始めた画面の利用者 ID と操作の記録の ref も空のままだった（thermos と Opus のレビュー）。片付けを resetSharedSession の1つにまとめ、初期の ref を覚えた状態からそろえ、2つの試験を足した | 記録 |
| 2026-12-19 | HIRANO-716 | vacuous-test | 動きの一覧の照合が時間を部分一致で比べて 1200ms と 200ms を区別できず、規則の2つ目以降のセレクタも見ていなかった。reduce の単体試験は題名の振る舞いを確かめていなかった（thermos と Opus のレビュー）。集合の完全一致とすべてのセレクタで照合し、時間の列の書き換えとセレクタの追加の変異で修正前に失敗・修正後に通過を確認した。reduce の試験は削り drive に任せた | ルール化待ち HIRANO-767 |
| 2026-12-19 | HIRANO-716 | parallel-label-tables | 動きのある規則の一覧を motion-css の試験の配列と docs/motion.md の表の2か所に持ち、生の値の検査も2本の試験に分かれていた（thermos のコード品質担当）。表を正本にして配列と重複した試験を消した | 文章のみ: 2つの表が同じ事実を写しているかは表の意味を読む必要があり、検査では決められない |
| 2026-12-19 | HIRANO-716 | ua-default-motion | 名前を付けた上部の帯とタブバーの入れ替えが、ブラウザ既定の 250ms の ease のまま、トークンにも一覧にも載っていなかった（Opus のレビュー）。つなぎの部品の既定をトークンで決め、一覧に行を足した | 記録 |
| 2026-12-20 | HIRANO-748 | guard-misses-equivalent-forms | status だけの拒否の検査が、その status と関係のない前の code の判定・読んだだけの code・名前が code のプロパティで通し、分割代入の改名・let の別名・Number()・否定の比較の反対側・some による表の引き方を見逃し、論理和でつないだ status の分岐を誤って拒んだ（Opus のレビュー）。前の code はその status に結び付いたものだけを数え、比較・添字・引数に使った code だけを読んだとみなし、悪例を試験に足した | ルール化待ち HIRANO-737 |
| 2026-12-20 | HIRANO-748 | duplicated-ast-helpers | status だけの拒否の検査で、型の包みを親へたどる処理を scripts/typescript-ast.mjs と別に2つ書いた（Opus のレビュー）。outermostTransparentWrapper と lineOf を共有側に置き、withoutTransparentWrappers に追加の包みを渡せるようにして使った（HIRANO-729 の検査で見つかるのは lineOf の写し） | ルール化 HIRANO-729 |
| 2026-12-20 | HIRANO-748 | guard-misses-equivalent-forms | status だけの拒否の検査が、code の比較を status より前に書いた組と、中身のない case から流れ込む case を誤って拒み、ログやナビゲーションに渡しただけの code・state を判断とみなし、`!(…)` の否定と括弧で包んだ比較の二重の指摘を扱えていなかった（thermos のバグ担当）。code を分ける名前の関数に渡したときだけ数え、`&&` の左の code と流れ込む case を見て、括弧の内側だけを判断にした | 文章のみ: HIRANO-737 の一式は harness の禁止ルールだけを試す。専用の検査は見る書き方が検査ごとに違い、一式にできない。検査が見る形と見ない形を悪例と docs/verification.md に書く |
| 2026-12-21 | HIRANO-785 | conflated-state-kinds | Attempt 2 への昇格で起きた例外を、入力検証の誤りや保存されなかった batch まで一律に「結果不明」として Run を失敗させ、Attempt 1 の本当の理由を消していた（thermos と Opus のレビュー）。Attempt 2 が保存されたかを読み戻し、読めないときだけ不明にした | ルール化待ち HIRANO-821 |
| 2026-12-21 | HIRANO-785 | untested-branch | 昇格の batch の失敗、Attempt 2 待ちの取り消し、Attempt 2 の受付不明の分岐に試験がなかった（thermos と Opus のレビュー） | ルール化 HIRANO-717 |
| 2026-12-21 | HIRANO-785 | unordered-single-row | 同じ Run に dispatch が2行になったのに、受付の読み戻しが run_id で ORDER BY なしの1行を読み、Attempt 2 の行を返し得た（thermos と Opus のレビュー）。dispatch_key で引くようにした | 記録 |
| 2026-12-21 | HIRANO-785 | relaxed-invariant-check | 照合で昇格の原価 entry を認めたとき、settled と released の判定を「Provider 原価 entry が1件以上」のまま残し、Attempt 2 の entry が欠けても通っていた（thermos と Opus のレビュー）。終端の entry がちょうど1件であることを見るようにした | 記録 |
| 2026-12-22 | HIRANO-794 | vacuous-test | T-SAFE-02 の作成画面の照合が注意の文言だけを見ており、「確認して続ける」の aria-describedby を外しても、要録の前年度記録・イラストの画風・製作の季節を判定から外しても通った（Opus のレビュー役）。describedBy を照合値に足し、Fixture でその欄に個人情報を入れた。再レビューで、mail の文言の差し替え・案内の冒頭文・disabled も守られていないと分かり、共通部品の描画試験を足した。変異で直す前の照合が不一致7件・3件になることを見た。修正前に失敗・修正後に通過を確認 | ルール化待ち HIRANO-767 |
| 2026-12-22 | HIRANO-794 | copied-hook-wiring | 案内の部品だけを共通にし、6画面の確認カード（見出し・文言・案内・2つのボタン・aria-describedby の配線）を画面ごとに並べたままにした（thermos のレビュー）。カード全体を compose-privacy-check.tsx にまとめた | 記録 |
| 2026-12-23 | HIRANO-745 | unscoped-transition-state | 「生成中を見た」という状態がどの実行のものかを持たず、受付不明の解除や前の結果への移動で、見届けていない成功結果にも完了のチェックを出す経路があった（Opus のレビュー） | 記録 |
| 2026-12-23 | HIRANO-689 | guard-misses-equivalent-forms | runtime.md の再開リンクの見出し検査で、行頭の `#` を正規表現で拾うだけにしたため、コードブロック・HTML コメント・閉じていないフェンスの中の `#` 行も見出しと数え、見出しを消しても検査が通った（Opus のレビュー役と thermos）。フェンスとコメントを除いてから探すようにし、試験を足した。変異で除去を外すと試験が失敗することを見た | ルール化 HIRANO-689 |
| 2026-12-23 | HIRANO-689 | upstream-misattribution | runtime.md で、Linear へ再開メモを残すという読み替えを「原文の pause-safely は…」と原文の振る舞いとして書き、原文の成果物の保存・読み戻しの手順も落としていた（Opus のレビュー役）。読み替えの規則として書き直し、手順2〜5の扱いを足した。main の取り込み後の再レビューで、記録がない時も診断するのを「原文のとおり」と書いた箇所と、イシューがない作業の残し先が抜けた箇所も見つかり、直した | 一回限り |
| 2026-12-23 | HIRANO-736 | guard-misses-equivalent-forms | 読み取りの失敗を空の値にする検査の初版が、existsSync で分ける書き方、読み取り関数の別名と分割代入、変数に置いた Promise の .catch、空の値の定数、名前付きの handler、共通の読み取り関数を包む catch、0 と三項演算子を見逃した（thermos のバグ担当と Opus のレビュー）。悪例を足し、検査の各判定を外す変異16件がすべて試験で落ちることを見た。2回目の Opus のレビューでも、読み取りの結果を入れた変数、`!==` や EACCES を混ぜた ENOENT の条件、existsSync の後の return と continue、finally、`fs["名前"]`・`.call`、手書きの引数の解析を見逃していた。悪例を足し、変異26件がすべて落ちることを見た | 文章のみ: HIRANO-737 の一式は harness の禁止ルールだけを試す。専用の検査は見る書き方が検査ごとに違い、一式にできない。検査が見る形と見ない形を悪例と docs/verification.md に書く |
| 2026-12-23 | HIRANO-736 | untested-branch | 入力の台帳が CLI 単位で、core6 の review.json・recovery-reapply の --restored・verify-app の run の scenario に試験がないまま通っていた（Opus のレビュー）。台帳を引数単位にし、parseArgs の文字列の引数は inputs か flags のどちらかに書かないと落ちるようにした | ルール化 HIRANO-717 |
| 2026-12-23 | HIRANO-736 | overstated-rule-state | 台帳の HIRANO-556 の行（要件の T-ID の打ち間違いを黙って無視）を「ルール化 HIRANO-736」にしたが、新しい検査は CLI の入力ファイルの読み取りしか見ず、その誤りは捕まえない（thermos のバグ担当と Opus のレビュー）。元の「文章のみ」に戻し、ルールが捕まえる #421 の行だけを書き換えた | 文章のみ: 検査がどの誤りを捕まえるかは誤りの中身との照合が要り、機械で判定できない。行を書き換える前に、その行の誤りを悪例にして検査が落ちるか確かめる |
| 2026-12-23 | HIRANO-736 | silent-none-fallback | verify-app の合成モードの AI 設定とシナリオの解決が、共通の読み取りの結果を found かどうかの真偽で使い、読めないファイルを「ない」と同じに扱った（thermos の保守性担当のレビュー）。optionalInput（ないは null、読めないは失敗）に替えた | 文章のみ: 結果を found かどうかで分ける書き方は、ないと読めないを同じに扱ってよいかが呼び出し元の意味で決まり、静的に見分けられない。ないことだけを許す箇所は optionalInput を使う |
| 2026-12-23 | HIRANO-736 | forwarded-args-ignored | `pnpm check:harness --prune` の引数が、つないだ最後の新しい検査に渡って黙って無視され、harness-check の --prune・--self-test が pnpm 経由で効かなくなった（thermos のバグ担当のレビュー）。新しい検査は引数を受けると終了コード 2 で止め、直接の実行方法を示す（試験で固定） | 一回限り |
| 2026-12-23 | HIRANO-736 | input-cap-breaks-large-snapshot | 共通の読み取りの既定の上限 64 MiB が、recovery-reapply・recovery-drill の大きな .sql の写しにもかかり、本番の写しを読めなくした（thermos のバグ担当のレビューで 70 MB を再現）。.sql は上限なしで読み、64 MiB を超える写しの試験を足した | 一回限り |
| 2026-12-23 | HIRANO-737 | guard-misses-equivalent-forms | 正規表現の禁止ルールが同じ意味の書き換え（別名代入・分割代入・globalThis 経由・`?.`・`["x"]`・`(0, x)`・括弧・`Reflect.apply`・`.call`・`.bind`）ですり抜け、レビューのたびに悪例を継ぎ足していた（HIRANO-551・701・702・707・708 などの指摘の積み重ね）。大域の識別子の9ルールを型検査器で参照先を解決する banned-global に移し、残る19ルールには系統ごとの抜け道一式で落ちることを試験で必須にした。一式で新たに見つかった既存の弱い assert（notEqual(…status, 201)）は 409 と code に直した | ルール化 HIRANO-737 |
| 2026-12-23 | HIRANO-737 | guard-misses-equivalent-forms | 型で解決する banned-global の初版も、`??=`・即時関数・getter・配列・`Map` 経由の fetch、変数に入れて展開した `dangerouslySetInnerHTML`、`setAttribute("srcdoc")`、`getOwnPropertyDescriptor` の setter、`timers/promises`、`Reflect.get(globalThis, "process")`、Date の派生クラスの `super()` を見逃し、正規表現の一式は1行の書き方しか試していなかった（thermos の2本と Opus のレビュー）。fetch は注入の位置だけを許す形にし、持ち主を名前ごとに悪例で当たるものだけにして試験で固定し、正規表現は改行した書き方を試して見逃すルールに移し先（HIRANO-798）を宣言させた | ルール化 HIRANO-737 |
| 2026-12-24 | HIRANO-800 | docs-claims-unverified-behavior | 文書に「sign-in の 503 では Session を変えない」と書いたが、上流が成功で本文が読めない経路では Better Auth が作った Session が残りうる（Opus のレビュー）。5xx の場合に限った書き方に直した | ルール化待ち HIRANO-724 |
| 2026-12-24 | HIRANO-800 | uneven-message-constants | 同じ差分で sign-in の 503 の文言は定数、revoke-all の 503 の文言はその場の文字列と持ち方が揃っていなかった（Opus のレビュー）。両方を定数にした | 一回限り |
| 2026-12-24 | HIRANO-784 | non-exhaustive-union-branch | SessionState に maintenance を足したのに、園の API の前の確認が「error か consent_required なら使えない、authenticated でなければ unauthorized」の述語の並びで受けていたため、メンテナンスがログイン切れになり作成画面の入力を捨てる経路ができた（thermos 2本と Opus のレビュー）。全状態を列挙する switch（sessionRejection）にして試験を足した | ルール化 HIRANO-806 |
| 2026-12-24 | HIRANO-784 | unstopped-inflight-work | 止める手順を足したとき、止める前の版で走り続ける定時処理（最長15分）と受付後の AI 送信（最長90秒）を考えず、毎時0分の注意を消していた（thermos と Opus のレビュー）。止める時刻の制限（毎時55分〜15分を避ける）と、waitUntil の30秒の上限を根拠にした2分の待ちを手順に入れた | 記録 |
| 2026-12-26 | HIRANO-803 | hang-without-timeout | /api/health の D1・R2 への到達確認に時間の上限がなく、応答しないまま止まると 503 も返さず Worker の上限まで待つ（thermos 2本と Opus のレビュー）。platform の scheduleAfter で3秒の上限を付け、止まったままの D1 で unreachable になる試験を足した | 文章のみ: 外部 I/O の await に上限が要るかは呼び出しの目的で決まり、静的に一律には決められない。死活確認のような応答時間が目的の経路は試験で上限を示す |
| 2026-12-26 | HIRANO-803 | untested-branch | 定期処理で AI の実行が失敗したとき run を失敗にする分岐に試験がなかった（thermos と Opus のレビュー）。D1 の候補取得だけを失敗させ、failed_tasks・reject・ログに本文を出さないことを見る試験を足した | ルール化 HIRANO-717 |
| 2026-12-26 | HIRANO-803 | docs-claims-unverified-behavior | 文書に「Cloudflare の Cron Events でも失敗として数えられる」と書いたが、試験が示すのは waitUntil の reject だけだった（thermos 2本と Opus のレビュー）。実環境で未確認と書き直し、確かめる先を HIRANO-771 にした | ルール化待ち HIRANO-724 |
| 2026-12-26 | HIRANO-803 | leaked-error-detail | 定期処理の失敗で元の例外をそのまま waitUntil に渡したため、本文を出さない方針の AI の実行の失敗まで例外の文面ごと Cloudflare のログに出る経路ができた（thermos のレビュー）。失敗した処理の名前だけを持つ ScheduledRunFailedError で reject するようにした | 記録 |
| 2026-12-26 | HIRANO-803 | unthrottled-public-probe | 認証のない /api/health が要求ごとに D1 と R2 の課金対象の操作を起こし、障害中はログも要求ごとに出た（thermos と Opus のレビュー）。同じ isolate では結果を10秒使い回し、連打しても1回しか問い合わせない試験を足した | 記録 |
| 2026-12-26 | HIRANO-803 | generic-helper-in-domain | 汎用の例外の整形を retention ドメインの describeFailure から health と定期処理が借りていた（thermos のレビュー）。platform/failure.ts に移し、retention は自分の code を見てからそこへ渡すようにした | 記録 |
| 2026-12-26 | HIRANO-803 | uneven-message-constants | 定期処理で AI の実行だけが別の記録経路を通り、失敗の event 名・重大度が他の処理と揃っていなかった（thermos のレビュー）。全処理を runLoggedScheduledTask に揃えた | 文章のみ: 同じ種類の出力の持ち方が揃っているかは意味で決まり、静的に照合できない。共通の関数を通すことで揃える |
| 2026-12-26 | HIRANO-803 | incomplete-event-coverage | 「実行ごとに必ず1行」としたのに、メンテナンス中に止めた実行では scheduled_run が出ず、来ないことを条件に通知すると誤報になる（thermos のレビュー）。outcome skipped の行を出すようにした | 記録 |
| 2026-12-26 | HIRANO-803 | inflight-request-shared | /api/health の使い回しで、確かめている最中の Promise を別の要求と共有していたため、最初の要求が取り消されると I/O とタイマーが止まり、続く要求が時間の上限なしで待ちうる（修正の再レビュー、Opus）。確かめ終えた値だけを使い回すようにし、試験を続けて呼ぶ形に変えた | 記録 |
| 2026-12-27 | HIRANO-790 | conflated-state-kinds | 画像の結果の詳細で、同意待ち（403 CONSENT_REQUIRED）を不明な失敗として出していた（Opus のレビュー役）。imageDetailFailure で再読み込みと同意の案内に分けた | ルール化待ち HIRANO-821 |
| 2026-12-27 | HIRANO-790 | non-exhaustive-union-branch | ホームの最近の結果が同意待ちをログイン切れと同じ「読み込み中」に寄せ、同意の画面へ移らなかったときに止まったままになる経路があった（thermos のレビュー）。題名と再取得を出し、試験を足した | ルール化 HIRANO-806 |
| 2026-12-27 | HIRANO-796 | focus-target-disabled | 要録の生成中に「入力に戻る」を押すと、移し先の最初の欄が disabled なので focus が空振りし、ボタンも消えてフォーカスが body に落ちた（thermos と Opus のレビュー）。劇・製作と同じく生成中はボタンを押せなくした | 記録 |
| 2026-12-27 | HIRANO-796 | copied-hook-wiring | 確認の段のフォーカスを共通 hook にしたのに、見出しの ref 2つと「入力に戻る」の手順を6画面に写していた（thermos の保守性担当）。hook が ref と backToInput を持つ形にした | 文章のみ: どこまでが同じ配線かは画面の意味で決まり、静的に照合できない（typescript-best-practices の規則） |
| 2026-12-27 | HIRANO-796 | duplicate-state-shape | 同じ確認の状態を、イラストは段ごとの union、ほかの5画面は誤りをどの段でも持てる平らな形で持ち、ぬりえ・イラストだけ確認済みを ready と呼んでいた（thermos の保守性担当）。compose-check.ts の ComposeCheckState に揃え、confirmed に統一した | 文章のみ: 二つの型が同じ概念かは意味で決まり、静的に照合できない。共有の型を置いて寄せる |
| 2026-12-27 | HIRANO-796 | id-written-twice | 欄の id を移し先の表と JSX の id・htmlFor に二重に書き、片方だけ直しても型で捕まらなかった（thermos と Opus のレビュー）。JSX を表の参照に変えた | 記録 |
| 2026-12-27 | HIRANO-796 | vacuous-test | 「開いた直後にフォーカスを奪わない」試験が描画前の値を比べ、drive の確認済みの判定が H2 かどうかだけを見ていた（thermos と Opus のレビュー）。描画直後の値と画面ごとの見出しの id を照合する形にし、入力の段でも最初の欄へ移す変異で6件落ちることを見た。修正前に失敗・修正後に通過を確認 | ルール化待ち HIRANO-767 |
| 2026-12-27 | HIRANO-796 | untested-branch | 入力の段で誤りがないときの編集が同じ状態を返す分岐（editedComposeCheck）に試験がなく、毎回新しい状態を返す形に戻しても通った（修正後の再レビュー、Opus）。6画面の reducer で参照が同じことを見る試験を足し、戻すと6件落ちることを確かめた | ルール化 HIRANO-717 |
| 2026-12-27 | HIRANO-789 | real-time-window | drive の home-bento が「動かなかった」と決める 300ms と上限の 1500ms を見張りの開始から数え、クリックの反映が遅い CI ではカードが動く前に見張りが終わった。クリックの前に 400ms 待たせる変異で、元の形は同じ失敗（3/3）、直した形は成功。見張りを support/frame-watch.mjs にまとめ、どちらも操作の反映の後から数える | ルール化 HIRANO-910 |
| 2026-12-27 | HIRANO-789 | resize-blocks-layout-motion | 直した後も「動いたフレーム 0」が約50回に2回出た。drive の全画面スクショが resize を起こし、motion はその後 250ms（または次の更新まで）並べ替えの動きを止めて並びだけ変える（motion に印を入れて確認）。全画面スクショ直後の操作80回で、待たない形は7回動かず、resize から 250ms を待つ形は0回。frame-watch が resize の記録を必須にし、操作の前に待つ | 記録 |
| 2026-12-27 | HIRANO-795 | overbroad-pattern | 名前の判定から動物の呼び名を外す規則が広すぎ、かねこ・よしか・ともぞう（助詞と見なした文字で区切った後ろが動物）、たいよう・太陽・ほたる（名前にもなる語）、ごうし・こひめ（接頭の除去）を名前と判定しなくなった（thermos 2本と Opus のレビュー）。区切りを「の・な」と敬称・漢字の直後の助詞に絞り、名前にもなる語を語彙から外し、対照の名前を shouldFind に足した。再レビュー（Opus）で、漢字の直後の助詞の扱いで 山田よしか が、接頭の「ご」で ごとう が落ちると分かり、助詞を外すのは敬称の直後だけ、接頭は動物の語の前の「お」だけにした | 文章のみ: 語と名前の重なりは語ごとの判断が要り、試験の対照例で守る |
| 2026-12-27 | HIRANO-795 | vacuous-test | T-SAFE-02 に足した SAFE02-PII-11 が注意の見出しだけを照合し、動物の呼び名を名前と数える旧実装でも同じ「名前らしい文字があります」になって通った（thermos と Opus のレビュー）。名前を含めずメールアドレスの注意だけが出る入力に変え、旧実装で不一致・新実装で一致を確認。修正前に失敗・修正後に通過を確認 | ルール化待ち HIRANO-767 |
| 2026-12-27 | HIRANO-795 | scattered-word-lists | 名前でない語の判定が、似た働きの集合6つと助詞の正規表現3つに分かれ、照合の規則も集合ごとに違った（thermos のコード品質レビュー）。かなの語を1つの集合と1つの候補の作り方にまとめ、文字の種類は正規表現の名前付きグループで1度だけ決めるようにした | 記録 |
| 2026-12-27 | HIRANO-809 | credential-spec-gaps | 園ごとの API キーの要件案（ADR-054）に、秘密を預かるときの決まりが抜けていた（Opus レビュー）：事業者への確認を待つ間の削除・降格・差し替えとの重なり、暗号化の鍵の入れ替えの終わらせ方と漏れたときの手順、復旧でのキーの復活、エラー本文と冪等の記録からの漏れ、契約者が事業者の画面で職員の入力を読める経路。それぞれ条件と T-KEY-01 の確かめ方を書いた | 記録 |
| 2026-12-27 | HIRANO-792 | untested-branch | 時計が戻って前の時間帯の時刻で届いた送信を断る分岐と Retry-After に試験がなかった（thermos と Opus のレビュー）。断ること・件数と回数の行が変わらないこと・Retry-After が3600を超えないことを試験した | ルール化 HIRANO-717 |
| 2026-12-27 | HIRANO-792 | docs-claims-unverified-behavior | 利用者ごとの HMAC の行を足したのに、app-store-listing・06・tenant-isolation の説明が「利用者に結び付かない」のままだった（thermos と Opus のレビュー） | ルール化待ち HIRANO-724 |
| 2026-12-27 | HIRANO-792 | bundled-scheduled-task | 2つの表の消去を1つの定時処理の名前にまとめ、片方の失敗がもう片方を止め、ログでどちらか分からなかった（thermos と Opus のレビュー）。retention.client_error_report_limits に分けた | 記録 |
| 2026-12-27 | HIRANO-780 | measurement-window-leak | SSE 切断の測定で、切断が効いたかと cursor 再利用の判定に、再取得ボタンを押した後の接続とページの失敗が混ざっていた（Opus レビュー） | 一回限り |
| 2026-12-27 | HIRANO-780 | underspecified-verdict-rules | SSE 切断の測定が、一部のパターンや1回だけ回したときも合格と書いていた（Opus レビュー） | 文章のみ: 判定に要る母数は測定ごとに違い、型や lint で一般に書けない |
| 2026-12-27 | HIRANO-780 | cleanup-skipped | 測定が自分で起動する途中に Ctrl-C を受けると、run の id を後始末へ渡す前なので wrangler と vite が残る（Opus レビュー） | 一回限り |
| 2026-12-27 | HIRANO-780 | secret-literal | 検証の文書に開発環境の固定 URL（アカウントのサブドメインを含む workers.dev）を書き、既存の public-repo-hygiene の試験が止めた | ルール化 #396 |
| 2026-12-27 | HIRANO-780 | fault-injector-drops-data | SSE 切断の中継が、frame を書いた直後に接続を閉じていたため、Chromium が届いた frame をページに渡さないことがあり、クライアントの cursor の誤りに見えていた（HIRANO-804 の測り直し）。閉じる前に 50ms 置き、間隔を見る試験を足した | 一回限り |
| 2026-12-27 | HIRANO-793 | vacuous-test | 作成画面が同意の画面に切り替わらないことの試験で、get-session がいつもログイン済みを返し、Session を確かめ直しても通る形だった（Opus のレビュー役）。機能一覧の後は get-session も同意待ちを返す形に直した。フックに確かめ直しを足した変異で画像2件・メール1件が落ち、外すと通る（修正前に失敗・修正後に通過を確認） | ルール化待ち HIRANO-767 |
| 2026-12-27 | HIRANO-793 | untested-branch | 製作・劇・要録の作成画面の同意待ちの文言と、AI 結果の整理で Session を確かめ直す分岐に試験がなかった（thermos のバグ担当と Opus のレビュー役）。文言の表と通知の表の試験を足した | ルール化 HIRANO-717 |
| 2026-12-27 | HIRANO-793 | conflated-state-kinds | ホームで、機能一覧の同意待ちを「AI Appの状態を確認できません」という取得の失敗に寄せていた（Opus のレビュー役）。同意が必要という案内に分けた | ルール化待ち HIRANO-821 |
| 2026-12-27 | HIRANO-793 | mode-flag-scatter | 文章の利用可否を3つの真偽値に分けて返し、作成画面4つの7か所で三項の連鎖を1段ずつ深くした（thermos の保守性担当）。1つの和型で返し、文言は satisfies Record の表から引くようにした | 文章のみ: どの状態を1つの値にまとめるかは設計の判断が要り機械化できない。状態が増えたときの文言の漏れは表の型が止める |
| 2026-12-27 | HIRANO-793 | unconstrained-option-type | useFeatureAvailability の onConsentRequired を省略でき、新しい呼び出し元が同意待ちを黙って無視しても型が止めなかった（Opus のレビュー役）。必須にし、作成画面は null を明示するようにした | 文章のみ: 省略してよい引数かは API ごとの判断で、lint では見分けられない |
| 2026-12-27 | HIRANO-805 | vacuous-test | 招待の試験が「所属する園がありません」の札だけを見ていて、園の一覧の読み直しに失敗して別の札が出ても通った（Opus のレビュー）。3種類の札がどれも出ないことを見る形にし、読み直しを 500 にする変異で、元の判定は3件とも通り、直した判定は2件落ちることを見た。修正前に失敗・修正後に通過を確認 | ルール化待ち HIRANO-767 |
| 2026-12-27 | HIRANO-805 | vacuous-test | drive の参加済みの判定が、同じ画面での1回目の受け入れの読み直しで先に札が消えるため、already_member の読み直しを消しても通る形だった（Opus の再レビュー）。別のタブで受け入れてから古い画面で受け入れ直す形にし、already_member の1行だけを消すと落ちることを見た。修正前に失敗・修正後に通過を確認 | ルール化待ち HIRANO-767 |
| 2026-12-27 | HIRANO-805 | captured-callback | 受け入れの応答を待つ間に画面が描き直されると、押した時点の古い通知の関数を呼ぶ形だった（Opus のレビュー）。同じファイルのほかの hook と同じ useLatest で、呼ぶ時点の関数を参照する | 記録 |
| 2026-12-27 | HIRANO-805 | cleanup-skipped | 試験が差し替えた window の location と history を戻さなかった（Opus のレビュー）。finally で戻す | 文章のみ: 何を戻すかは差し替える対象ごとに違い、一律に検査できない（tdd の規則） |
| 2026-12-27 | HIRANO-805 | unclosed-extra-tab | drive の別のタブは途中で失敗すると閉じなかった（Opus のレビュー）。finally で閉じ、シナリオで直接開く・待つ形を検査で止めた | ルール化 HIRANO-823 |
| 2026-12-27 | HIRANO-595 | dismiss-before-release | 起動演出を指が触れた瞬間に閉じたため、200ms より長いタップでは離した指の click が下の「ログイン」に届いた（Opus と thermos のレビュー）。click で閉じる形にし、350ms 触れて離す drive の手順が修正前に失敗・修正後に通過を確認 | 記録 |
| 2026-12-27 | HIRANO-595 | untested-branch | 重なった瞬間に真ん中の実が光る描画、描く準備の例外、マークの画像が読めないときの分岐に試験がなかった（thermos と Opus のレビュー）。3つとも試験を足した | ルール化 HIRANO-717 |
| 2026-12-27 | HIRANO-595 | docs-claims-unverified-behavior | verify の説明が、強制終了の5.9秒と動きを減らす設定の200msを、退場の時間やマークを見せる時間と区別せずに書いていた（Opus のレビュー） | ルール化待ち HIRANO-724 |
| 2026-12-27 | HIRANO-804 | dead-end-state | AI 結果の観測が、画面の中断ではない AbortError で終わると何も表示を変えず、「状態を確認中」のまま再取得のボタンも出なかった（thermos と Opus のレビュー）。中断は画面の signal だけで判断して通信の失敗として再接続し、観測が終わる経路はすべて確認の GET を通す形にした。試験を足した | 文章のみ: どの終わり方に次の操作が要るかは画面ごとの判断が要り、静的に見つけられない。終わり方ごとの表示を hook の試験で確かめる |
| 2026-12-27 | HIRANO-804 | retry-offered-for-permanent-rejection | 再接続の上限を延ばしたとき、直らない 500 と、cursor を戻しても続く 409 まで約3分くり返す形にした（Opus のレビュー）。再接続は通信の失敗と 502・503・504 に絞り、409 は続けて3回で止め、それぞれ試験を足した | 文章のみ: どの応答が待てば直るかは API の意味で決まり、静的に判定できない。待てば直る status を1つの集合に置いて SSE と GET で使う |
| 2026-12-27 | HIRANO-804 | infinite-animation-finished | drive の motion-entrance が、本文の中のすべての動きに finish() を呼び、ホームの履歴の読み込みが長いと、終わらない skeleton の光まで対象にして InvalidStateError で落ちた（CI で1回）。履歴の応答を8秒遅らせて同じ失敗を再現し、終わりのある動きだけを対象にして通ることを確かめた | 一回限り |
| 2026-12-27 | HIRANO-816 | real-time-window | /api/health の「D1 が止まる」試験が、上限を 50ms に縮めたまま本物の R2 にも問い合わせ、遅い CI で R2 まで unreachable になった（main の CI で1回）。CPU を取り合う条件では R2 の応答が 107〜230ms かかり 24回中24回失敗。時計を手で進め、止まる側も答える側も試験の中で作る形にし、同じ負荷で 24回中0回。本物の D1・R2 に届くかどうかの結果を見る試験は setTimeout を止めて上限が来ないようにし、上限を縮める引数 deadlineMs は消した | ルール化 HIRANO-910 |
| 2026-12-27 | HIRANO-816 | await-before-assert | 直した試験が、本番の上限を延ばすと失敗せず応答を待ち続けた（thermos のレビュー）。応答を待つ前にログを確かめる形にし、上限 3.001秒と上限なしの変異で、試験名つきで失敗することを確かめた | 記録 |
| 2026-12-27 | HIRANO-817 | docs-claims-unverified-behavior | 流量制限の説明で、枠を IP ごとに分けたことの代償（同じ IP の共有、多数の IP からの総当たり）と登録・再送などの上限を書かず、確かめ方の「30回とも 401 なら効いていない」を言い切っていた（thermos 2本と Opus のレビュー）。入口ごとの表と限界を書き、「可能性が高い」に直した | ルール化待ち HIRANO-724 |
| 2026-12-27 | HIRANO-817 | vacuous-test | 総当たりと転送ヘッダーの試験に、正しいパスワードで入れる対照がなく、全員が1つの枠を共有する形に壊しても通った（thermos の保守性担当）。別の IP からのログインを最後に確かめる形にし、全員で共有する変異で、修正前に失敗・修正後に通過を確認 | ルール化待ち HIRANO-767 |
| 2026-12-27 | HIRANO-817 | untested-branch | 送信元 IP のヘッダーがない要求の扱いを文書に書いたのに試験がなかった（thermos の保守性担当）。転送ヘッダーを毎回変えても1つの枠で止まる試験を足した | ルール化 HIRANO-717 |
| 2026-12-27 | HIRANO-817 | property-options-bypassed | 新しいプロパティが fuzzOptions を使わず、FUZZ_RUNS と FUZZ_SEED が効かなかった（thermos の保守性担当）。使う形にし、500回に増やしても送信元 IP が有効な値のままになるようにした | 記録 |
| 2026-12-27 | HIRANO-817 | duplicated-ast-helpers | bundle を workerd で起動する処理を、registration の試験の2か所に続けて3つ目に写した（thermos の保守性担当）。helpers/bundled-worker.mjs にまとめて3か所で使う（関数に分けていない手順の写しなので、HIRANO-729 の検査では見つからない） | ルール化 HIRANO-729 |
| 2026-12-27 | HIRANO-805 | docs-claims-unverified-behavior | 機能マップに「園の一覧を読み直している間は更新中と出る」と書いたが、先に別の園へ所属している人には出ない（Opus のレビュー）。所属の有無で文を分けて書き、複数園の文の並びを試験で固定した | ルール化待ち HIRANO-724 |
| 2026-12-27 | HIRANO-805 | untested-branch | 受け入れ API の応答の園の ID と、招待カードの文の折り返しに試験がなく、消しても通った（Opus のレビュー）。受け入れと再送の応答、CSS の確認を足し、どちらも消すと落ちることを確かめた | ルール化 HIRANO-717 |
| 2026-12-27 | HIRANO-805 | speed-dependent-assertion | 受け入れ完了の文の並びの試験が、送信中の文と同じ形の段落を拾いうるのに、模擬の応答がすぐ返るので通っていた（Opus の再レビュー）。応答を 30ms 遅らせると落ちた。完了の文だけが持つ class で絞り、遅らせても通ることを見た | 記録 |
| 2026-12-28 | HIRANO-797 | unvalidated-config-shape | harness-check の baseline を JSON のオブジェクトかどうかだけで通し、件数が文字列だと違反があっても合格し、設定ファイルを渡した --prune が中身を消した（Opus のレビュー）。--init が作る形かどうかを読み込みの直後に確かめて止めるようにした | ルール化待ち HIRANO-819 |
| 2026-12-28 | HIRANO-797 | lenient-cli-args | harness-check の --baseline の値を忘れると、理由ではなく TypeError のスタックを出した（Opus のレビュー）。値がない・空なら理由を出して終了コード 1 にし、試験を足した | 文章のみ: harness-check は値の数が違うモードを自前で読む単体のファイルで、引数の読み方を一律に検査できない。新しい CLI は node:util の parseArgs を strict で使う |
| 2026-12-28 | HIRANO-797 | untested-branch | 文書に書いた「--self-test は baseline を読まない」「壊れた baseline を書き換えない」と、正しい baseline を拒まないこと（空、adopted なし、件数 0）に試験がなく、変異を入れても通った（Opus の2回のレビュー）。全モードの試験と受け入れる側の試験を足し、変異で落ちることを確かめた | ルール化 HIRANO-717 |
| 2026-12-28 | HIRANO-797 | allowance-kind-mismatch | 設定から "baseline": "text" を外すと、残った本文の記録と件数の比較が常に偽になり、違反を足しても合格した（Opus の2回目のレビュー）。本文の記録は合計を上限にして比べる | 一回限り |
| 2026-12-28 | HIRANO-729 | rule-message-misdirects | 重複の検査が、参照する定数や関数だけが違う大きい関数を「同じ処理」と呼び、置き換えると判定が変わる import を勧めた（thermos 2本と Opus のレビュー）。違う参照先の名前を並べて「引数にしてまとめる」と出す文に分け、悪い例の試験を足した。案内文の分岐に試験が届いていなかったのが見逃した理由 | ルール化 HIRANO-717 |
| 2026-12-28 | HIRANO-729 | guard-misses-equivalent-forms | 重複の検査が、内側の変数名の使い回し、省略可の印、まとめて export した補助関数、同じ行の2つ目の写しを見逃し、組み込みと同じ名前の引数がファイルにあると TypeError で落ちた（thermos のバグ担当と Opus の2回の再レビュー）。名前を宣言の有効範囲で解決する形に直し、悪い例に足した | 文章のみ: HIRANO-737 の一式は harness の禁止ルールだけを試す。専用の検査は見る書き方が検査ごとに違い、一式にできない。検査が見る形と見ない形を悪例と docs/verification.md に書く |
| 2026-12-28 | HIRANO-729 | untested-branch | 重複の検査の案内文、import できる範囲、書き方の違いをそろえる処理に試験がなく、変異58個のうち15個が試験をすり抜けた（Opus と thermos の保守性担当のレビュー）。試験を30件から54件に増やし、作り直した変異110個がすべて落ちることを確かめた | ルール化 HIRANO-717 |
| 2026-12-28 | HIRANO-729 | duplicated-ast-helpers | 重複の検査そのものが、req-trace と同じファイルの集め方を書き直した（thermos の保守性担当のレビュー）。scripts/repository-files.mjs に1つにした（関数の一部だけの写しなので、HIRANO-729 の検査では見つからない） | ルール化 HIRANO-729 |
| 2026-12-28 | HIRANO-729 | docs-contradicts-check | 重複の検査の説明に、大きい関数では参照先の名前の違いも無視すること、移動・改名の扱い、見つからない形の一部が書かれていなかった（レビュー3本）。docs/verification.md を実装に合わせた | 文章のみ: 説明の文と検査の実装の一致は機械で判定できない（HIRANO-727 の検査が見るのは、写したコマンドの数値だけ） |
| 2026-12-28 | HIRANO-822 | hydration-rewrites-cleared-state | drive が `/` を開いた直後に起動演出の印を sessionStorage から消すと、まだ起動していなかった画面の JS が印を書き直し、再読み込み後の演出が出ないことがあった（main の CI で1回落ち、手元で同じ失敗を再現）。アプリの JS がない画像の文書で消してから開く openAsNewLaunch にまとめ、消してから開くまでを空けると直す前は落ち、直した後は通ることを確かめた | 記録 |
| 2026-12-28 | HIRANO-810 | untested-branch | 園の API キーの登録で、パスワード確認の障害、事業者の確認を待つ間の Session の期限切れ・メール未確認・所属の重複、回数の返却、`cache-control: no-store`、監査の確かめ直しの結果を見る試験がなく、処理を消しても通っていた（Opus レビュー）。割り込みの試験を足し、処理を1つずつ壊した12通りのうち11通りが失敗することを確かめた。残る1つは入口の共通の処理も no-store を付けるため、結果が同じになる | ルール化 HIRANO-717 |
| 2026-12-28 | HIRANO-810 | overwritten-key-unnoticed | 暗号化の鍵の Secret を同じ名前で上書きすると、登録済みのキーがすべて復号できなくなるのに、定期処理は古い版の行しか開かないので気づけなかった（Opus レビュー）。今の版で最も古い1件も毎時開いて失敗を記録し、手順に同じ名前が無いことの確認を足した | 記録 |
| 2026-12-28 | HIRANO-812 | column-serves-two-purposes | 権限なしの確かめ直しの間隔を、表示用の最後の失敗の日時に相乗りさせたため、成功や別の失敗を挟むと10分の間隔が守られず、間隔の中の403が表示に残らなかった（Opus のレビュー2本）。確かめ直した日時の列を分け、失敗・成功・確かめ直しを時刻ごとに総当たりする検査を足した | 一回限り |
| 2026-12-28 | HIRANO-812 | external-call-before-commit | 権限なしのとき、事業者のモデル一覧の応答を Run の確定より前に待ち、クレジットの返却が最大で確認の期限だけ遅れた（Opus のレビュー）。Run の確定の後に記録と確かめ直しを行う形にし、確かめ直しの時点で返却済みなことの試験を足した。それでも同じ回のほかの園の Run が待つ（再レビュー）ので、確かめ直しは回の最後に移した | 一回限り |
| 2026-12-28 | HIRANO-812 | untested-branch | 印の無い失敗の原価、エラー本文が途中で止まるとき、キーの行を読めない障害、鍵が無い間の再送、イラストの実行、送信中に取り消された Run でのキー無効の記録に試験がなかった（Opus のレビュー2本と再レビュー）。それぞれ試験を足した | ルール化 HIRANO-717 |
| 2026-12-28 | HIRANO-812 | docs-claims-unverified-behavior | ADR-054 と 04 が、鍵の503と再送の判定の順序を書いておらず、03 の0円の範囲が「4xx」と広く、合成の Provider の機能数に劇脚本が入っていなかった（Opus のレビュー2本）。実装の挙動に合わせて直した | ルール化待ち HIRANO-724 |
| 2026-12-28 | HIRANO-812 | vacuous-test | キーを使った結果の総当たりで、操作する人の Session が時刻1で切れるため、要確認から戻す操作が時刻0でしか成功せず、状態の照合も無いので気づけなかった（Opus の再レビュー）。期限を延ばして状態も照合し、要確認にしない版を検出する試験と探索した状態数の下限を足し、修正前に失敗・修正後に通過を確認 | ルール化待ち HIRANO-767 |
| 2026-12-28 | HIRANO-811 | refetch-failure-drops-content | 設定のキーの欄で、変更の途中で通信が切れて取り直しにも失敗すると、一覧ごと消えて「変更できたか分かりません」の知らせともう片方の行の入力まで失われた（Opus のレビュー）。取り直しの失敗では前の内容を残し、取り直すボタンを足した。あわせて、登録より前に始めた取得の応答が後から届くと「未登録」に戻る（同じレビュー）のを、取得中に登録が変わったら捨てて取り直す reducer にした。逆に、登録の欄を開いた後に取り直しで見えた別の登録を知らせずに上書きし、園の切り替えの確認中に取り直しが終わると確定が効かなくなっていたのも、開いたときの登録との照合と、最新の園の一覧での判定に直した | 記録 |
| 2026-12-28 | HIRANO-811 | focus-target-disabled | 送信中に欄をまとめて無効にするので、キーを拒否された後もフォーカスが body に落ちたままだった（Opus のレビュー）。失敗ごとに、入れ直す欄へフォーカスを戻し、単体試験と drive で確かめる。逆に、片方の行の完了が、もう片方で入力中の欄からフォーカスを奪っていたので、自分の行の外にフォーカスがあれば動かさない | 文章のみ: どの欄へ戻すかは失敗の種類ごとの判断が要る。失敗の種類から欄を決める関数と、全種類の照合の試験で確かめる |
| 2026-12-28 | HIRANO-811 | dead-end-state | 削除の欄を開いている間に別の画面で登録が消えると、その行に操作のボタンが1つも残らなかった（Opus のレビュー）。欄に対象の登録の ID を持たせ、違えば閉じて理由と操作を出す。2回目のレビューでは、作成画面で園の状態と機能一覧を別々に取り直し、片方だけ失敗すると「確認できました」と出たまま生成できず、確かめ直すボタンも消えた。可否は、公開の有無と園の状態から描画のたびに決め、公開の有無を取れていない間は園の状態が変わるたびに取り直す形にした | 文章のみ: どの状態に次の操作が要るかは画面ごとの判断が要り、静的に見つけられない。登録が変わる・消えるの両方を画面の試験で確かめる |
| 2026-12-28 | HIRANO-811 | copy-assumes-context | 確かめ直しの「いまも使えます」が確かめた範囲を超え、ホームの「支払いや権限の理由」がキーの無効でも出て、キーが変わったときの「ほかの人が」が自分の操作でも出た（Opus のレビュー2本）。確かめた範囲だけを書き、理由と人を決めつけない文にした | ルール化待ち HIRANO-826 |
| 2026-12-28 | HIRANO-811 | parallel-label-tables | どの機能がどの事業者のキーを使うかを、画面の文言の表とサーバーの Provider の対応で別々に持っていた（Opus のレビュー）。契約に1つ置いて画面はそれを読み、サーバーの対応と一致することを試験で確かめる | ルール化 HIRANO-811 |
| 2026-12-28 | HIRANO-811 | untested-branch | キーを残す失敗の全件、操作中のログイン切れ、「やめる」、取り直しの失敗に試験がなく、drive の漏れの見張りも、見張りが効いている証拠を持たなかった（Opus のレビュー）。それぞれ足した | ルール化 HIRANO-717 |
| 2026-12-28 | HIRANO-811 | docs-claims-unverified-behavior | ADR の一覧が ADR-054 の画面を未実装と書いたままで、運営者の画面の状態の表示が未実装なことと、退園・降格のときの案内の場所がどこにも無かった（Opus のレビュー2本）。文書を実装に合わせ、案内を降格・退会の確認に足し、運営者の画面は HIRANO-825 に起票した | ルール化待ち HIRANO-724 |
| 2026-12-28 | HIRANO-811 | route-left-active | drive で、page.route の処理が応答を読んでいる途中にシナリオが終わると、閉じた後の読み取りが未捕捉の例外になり、合格した実行が失敗で終わった（自己検証で1回発生）。共通の runner が、閉じる前に route を外す。再現スクリプトで修正前5回中5回、修正後0回 | ルール化 HIRANO-811 |
| 2026-12-28 | HIRANO-813 | unsent-reported-as-unknown | Claude へ送る本文を作る途中の例外（知らない指定が出力の形に増えたとき）が Adapter の外へ出て、送っていないのに「受付が不明」になり、予約が照合待ちに残る形だった（Opus のレビュー2本、再現あり）。変換の失敗を値で返し、送らずに `provider_not_called` で終える試験を足した | 一回限り |
| 2026-12-28 | HIRANO-813 | early-key-reveal | 通信層を切り出したとき、園のキーを取り出す時点が送信の直前から要求を組み立てる時へ早まり、始める前に中断された要求でも取り出していた（Opus のレビュー）。ヘッダーを関数で渡して送信の直前に呼び、中断済みでは0回になる試験を足した | 一回限り |
| 2026-12-28 | HIRANO-813 | docs-claims-unverified-behavior | 検証文書が、生成の期限を100秒とだけ書き、受付直後の実行が30秒で打ち切られることを書いていなかった。型の照合と原価0円の根拠も、確かめた範囲より強く書いていた（Opus のレビュー2本）。確かめた範囲と推測を分けた | ルール化待ち HIRANO-724 |
| 2026-12-28 | #463 | floor-not-raised | 3回目として、試験を足した PR が test-floor.json の下限を上げず、2026-12-17 の main で root 48 件・api 9 件が下限より多いまま守られていなかった（本人判断で HIRANO-630 の行の文章のみをやめ、下限のファイルを廃止して、取り込み元の main で最後に通った CI の件数を CI result が自動で下限にする形にした） | ルール化 #463 |
| 2026-12-28 | HIRANO-747 | guard-misses-equivalent-forms | 文言の取り残しの検査が、無関係な短い文字列をつないで旧文言を作れると表示中とみなし、API に同じ言葉があるときも見逃した。逆に「で確かめる」のような地の文の断片を旧文言と取り違えた（thermos 2本と Opus のレビュー）。組み立ては差分で新しく現れた文字列を含むときだけ認め、API と画面を分け、囲まれた語句だけを比べる | ルール化 HIRANO-747 |
| 2026-12-28 | HIRANO-747 | guard-misses-equivalent-forms | 文言の取り残しの検査が、部品のファイルを移すか足すと前からある言葉まで新しいとみなして素通りし、「をピン留めしました。」のように句点で終わる待ち合わせも見逃した（thermos と Opus の2回目のレビュー）。分岐点の全ソースと比べ、囲みの中身の全体も候補にする | ルール化 HIRANO-747 |
| 2026-12-28 | HIRANO-747 | unvalidated-config-shape | copy-orphans.kept.json が壊れていると、理由ではなく TypeError のスタックを出した（thermos の保守性担当の2回目のレビュー）。理由だけを出して失敗する | ルール化待ち HIRANO-819 |
| 2026-12-28 | HIRANO-747 | guard-misses-equivalent-forms | 文言の取り残しの検査で、main に残った「直さなくてよい行」の項目が、後の本物の取り残しまで通した。正規表現の縦棒の後ろと、先に / がある行の正規表現も見逃した（Opus の3回目のレビュー）。分岐点にある項目は効かせず、重なる囲みも拾う | ルール化 HIRANO-747 |
| 2026-12-28 | HIRANO-818 | vacuous-test | 登録を流量制限から外したのに、同じ IP から20件登録する試験が 202 しか見ず、17件捨てられても通った（thermos の保守性担当）。利用者が20人できたことを数える形にした。修正前に失敗・修正後に通過を確認（登録の除外がないと3人、あると20人） | ルール化待ち HIRANO-767 |
| 2026-12-28 | HIRANO-818 | docs-claims-unverified-behavior | 文書に「10秒に3回」「入口ごと」と書いたが、実際は10秒あけない限り数え続け、設定の仕上げとログインの6桁コードは同じ枠だった（レビュー3本とも）。数え方を時計を進めて確かめ、書き直した | ルール化待ち HIRANO-724 |
| 2026-12-28 | HIRANO-818 | duplicated-ast-helpers | 送信元 IP を作る helper を足したのに、前からある試験に同じ式を残した（thermos の保守性担当）。helper に寄せた（番号を進める文と式に分かれた helper なので、HIRANO-729 の検査では見つからない） | ルール化 HIRANO-729 |
| 2026-12-28 | HIRANO-728 | conflated-state-kinds | 指導要録の画面が下書きの ready の dirty だけで未保存を見ており、保存に失敗した編集があっても離脱の確認なしで移動して編集が消えた（ルール化の調査で発見、実ブラウザで再現）。未保存の印をどの kind にも持たせ、kind で絞る前の状態からしか読めない textEditorUnsaved にした。ready などに絞った状態から求める書き方は型検査で失敗し、tests/text-editor-unsaved-types.test.mjs が悪例で確かめる。先に求めた値を後から ready と掛け合わせる書き方は型では止まらず、tests/compose-unsaved-draft-leave.test.mjs の4画面の離脱の試験で見る。下書き以外の状態の混同は HIRANO-821 で扱う | ルール化 HIRANO-728 |
| 2026-12-28 | HIRANO-728 | untested-branch | 指導要録で権限を失った後は離脱の確認を求めない条件を足したのに、消しても試験がすべて通った（thermos のバグ担当と Opus のレビュー）。実行結果が 404 に変わる経路で移動が止まらないことを確かめ、条件を消すと落ちることを見た | ルール化 HIRANO-717 |
| 2026-12-28 | HIRANO-728 | url-only-wait | drive シナリオが「破棄して移動」の後に URL が / になるのだけを待って次の画面を開き、離脱の見張りが外れる前だったため、確認が出て移動が中断した（CI の失敗で発見）。CPU を8倍遅くすると15回中15回失敗し、ホームの見出しまで待つ signedInHome では0回だった | 記録 |
| 2026-12-28 | HIRANO-727 | guard-misses-equivalent-forms | 写したコマンドの検査が、全角の括弧や「例：」の直後、太字、番号つきの一覧、`../../../scripts/` から始まるパスのコマンドを読まず、見ないものの説明にも書いていなかった（thermos と Opus のレビュー）。日本語と記号を区切りとして読み、悪例に足した | 文章のみ: HIRANO-737 の一式は harness の禁止ルールだけを試す。専用の検査は見る書き方が検査ごとに違い、一式にできない。検査が見る形と見ない形を悪例と docs/verification.md に書く |
| 2026-12-28 | HIRANO-727 | overbroad-pattern | 写したコマンドの検査が、同じ行の後ろにある別のコマンドの引数、リダイレクトの 2>&1、N=3 や OS=26.2 を設定に数え、正しい文書も止めた（thermos 2本と Opus のレビュー）。対象をリポジトリのスクリプトと下線を含む環境変数に絞り、良例に足した | 文章のみ: 文書の書き方と設定の見分けは対象ごとの判断が要り、試験の良例で守る |
| 2026-12-28 | HIRANO-727 | deleted-file-still-listed | 文書を集める git ls-files が、消して未ステージのファイルも返し、写したコマンドの検査が ENOENT で落ちた（thermos 2本と Opus のレビュー）。実在するファイルだけに絞った | 記録 |
| 2026-12-28 | HIRANO-818 | duplicated-ast-helpers | 送信元 IP を作る helper を足したのに、前からある試験に同じ式を残した（thermos の保守性担当）。helper に寄せた | ルール化待ち HIRANO-729 |
| 2026-12-28 | HIRANO-814 | reread-misses-cause | 画像の受付を額の判定で断った後、理由を読み直すまでに合計が下がると、理由が見つからず503になり、画像の画面が結果不明のまま送れなくなった（Opus のレビューが再現）。batch の判定で失敗したときは1回だけ受け付け直す | 記録 |
| 2026-12-28 | HIRANO-814 | copy-assumes-context | 止める額が画像1枚分より低い園にも「来月また作れます」と書き、止める額が解けた後にも「園のAIの設定を確認できました」と出し、次の1枚が入らないだけの園に「達しました」と書いた（Opus のレビュー）。止まる理由を型で分け、理由ごとの文言を試験で固定した | ルール化待ち HIRANO-826 |
| 2026-12-28 | HIRANO-814 | refetch-failure-drops-content | 額を変えた後の読み直しに失敗すると、利用状況の画面ごと失敗の表示に替わり「額を変えました。」が消えた（Opus のレビュー）。前の記録を残し、失敗だけを添える | 文章のみ: 取り直しの失敗で残すべき内容は画面ごとの判断が要る。取り直しに失敗したときの表示を画面の試験で確かめる |
| 2026-12-28 | HIRANO-814 | untested-branch | 額の保存の SQL から園長の条件・園の条件・版の園の条件を外しても試験が通った（Opus のレビューと変異の測定）。権限を確かめた後に失う11通りと、2つの園の額が混ざらない試験を足した | ルール化 HIRANO-717 |
| 2026-12-28 | HIRANO-814 | docs-claims-unverified-behavior | 04 の受付の説明に429 `ORGANIZATION_COST_STOPPED` が無く、利用状況の文書が読み取り専用のままで、復旧の説明が利用額も戻るように読めた（Opus のレビュー） | ルール化待ち HIRANO-724 |
| 2026-12-28 | HIRANO-814 | adjacent-suite-skipped | 受付のやり直しと利用状況の新しい欄が、画像の受付の試験1件と既存の drive 2本（usage-empty・usage-recorded）の前提を変えたのに、足したシナリオと関連の試験だけを回して PR を出し、CI で落ちた。画面のコードを変えたら、その画面を `screens` に持つ drive を全部回す | 記録 |
| 2026-12-28 | HIRANO-814 | copy-assumes-context | 止める額の上限を下げた後、上限いっぱいの園にも「上げるとすぐに作れます」と言い切った（Opus のレビュー）。「次の1枚が収まれば」と条件を書いた | ルール化待ち HIRANO-826 |
| 2026-12-28 | #528 | speculative-scaffolding | 最小導入の PR に、今の対象では使わない試験43ファイル分の読み替えとその検査まで入れていた。対象の2ファイルに要る分だけに減らし、判定が変わらないことを確かめた（Opus のレビュー） | 記録 |
| 2026-12-28 | #528 | docs-claims-unverified-behavior | 道具の戻し方を「2つ消すだけ」と書いたが、残る試験が消したファイルを import して落ちた（thermos と Opus のレビュー） | ルール化待ち HIRANO-724 |
| 2026-12-28 | HIRANO-717 | transform-reorders-branches | 変更した分岐の検査が、変換後のコードの分岐はソースと同じ順に並ぶと決め、JSX の key（最後に評価される）に分岐を書くと誤って止まるか、別の分岐と取り違えた（Opus のレビュー）。key を最後に数え、ビルド結果と配信の形の両方で4つの書き方を試験した | 記録 |
| 2026-12-28 | HIRANO-717 | exception-counted-as-branch | else のない if の偽の側を回数の引き算だけで出し、条件が例外で終わったときも届いたと数えた（thermos のバグ担当と Opus のレビュー）。うしろの文に進んだかも見て、条件の例外の試験を足し、ランダムに作るプログラムに早期 return と throw を足した（早期 return のあとの && も数え過ぎると分かり、直した）。区別できない形は文書に書いた | 記録 |
| 2026-12-28 | HIRANO-717 | cleanup-skipped | drive の網羅率の後始末を finally の先頭に置き、画面が落ちると録画の後始末が飛び、残りのシナリオと撮り直しも止まる形だった（thermos 2本と Opus のレビュー）。シナリオの直後に移し、失敗はそのシナリオの失敗として記録する | 文章のみ: 後始末の順番の正しさは、それぞれの処理が何を守るかの判断が要る。finally に投げうる処理を足すときは、ほかの後始末より後に置くか、try の中で済ませる |
| 2026-12-28 | HIRANO-717 | handwritten-dependency-list | 測る対象のパッケージを手で並べ、足したパッケージが黙って対象外になる形だった（thermos の保守性担当と Opus のレビュー）。packages の下を規則で拾い、まだないパッケージの名前で試験した | 文章のみ: 一覧が手書きでよいかは、足し忘れたときに何が起きるかの判断が要る。この一覧はなくした |
| 2026-12-28 | HIRANO-717 | vacuous-test | 分岐の選び方の試験が if と関数だけを見て、case・catch・くり返し・?:・論理演算の中身や複数行の見出しを壊しても通った（Opus のレビュー）。種類ごとの試験を足し、壊した実装で、修正前に失敗・修正後に通過を確認した | ルール化待ち HIRANO-767 |
| 2026-12-28 | HIRANO-717 | docs-claims-unverified-behavior | 検査の説明に「届いていない分岐はすべて差分の注釈に出す」と書いたが GitHub の注釈は10件までで、数えない分岐の一覧も欠けていた（thermos と Opus のレビュー）。上限と、数えない形・数え過ぎる形を書いた | ルール化待ち HIRANO-724 |
| 2026-12-28 | HIRANO-717 | navigation-drops-counts | drive の網羅率の記録が、シナリオの最後に読み込んだ画面の分しか残っていなかった。Chromium が画面の読み込みのたびに回数を捨てるためで、件数だけ見ても気づけなかった。CI の drive が時間切れになり、調べて見つけた。起動の指定で止め、画面を読み込んだ回数と記録の回数を毎回比べて、足りなければ失敗にした | 文章のみ: 測った量を別の数え方と照合する方法は、測るものごとに違う |
| 2026-12-28 | HIRANO-717 | unsatisfiable-check | ??= を分岐に数えたが、V8 は右の項の回数を記録しないため、両方の側を試験しても必ず「届いていない」と落ちた（Opus の再レビュー）。分岐から外し、数えないものに書いた | 文章のみ: 検査が満たせるかは、満たす例を実際に動かして確かめるしかない |
| 2026-12-28 | HIRANO-831 | copy-assumes-context | アプリから差し替えの操作を外したのに、失敗の知らせ・カードの注意・園の管理の確認文が「差し替えてください」のままで、削除の確認文も登録し直す場所を書いていなかった（Opus のレビュー2本）。Web とアプリの文を1つの表に並べ、アプリでは「ブラウザで」と書く。直した文も「ブラウザの設定の画面」とブラウザ自体の設定に読めたので、「ブラウザでminoriを開き、設定の画面で」にした | ルール化待ち HIRANO-826 |
| 2026-12-28 | HIRANO-831 | cleanup-skipped | 試験が window.Capacitor を置いた後に準備が失敗すると、消す処理に届かず、後の試験もアプリの中として動く（Opus のレビュー2本）。t.after で必ず消す | ルール化待ち HIRANO-832 |
| 2026-12-28 | HIRANO-831 | vacuous-test | アプリに事業者へのリンクが無いことを、登録の欄を開かないと Web でも0件になる数え方で見ていた（Opus のレビュー）。カードの中のリンクと入力欄が0件であることを見る。カードにリンクを足した版で、修正前に失敗・修正後に通過を確認 | ルール化待ち HIRANO-767 |
| 2026-12-28 | HIRANO-815 | docs-claims-unverified-behavior | ポリシーの下書きに「入力と生成物が園の契約者に見えないようにして送る」と書いたが、記録に残さない指定があるのは Google への要求だけだった。園の削除もまだ無いのに、依頼した時点でキーを消すと言い切った（Opus のレビュー）。その直しも、Google に何も残らないと読める書き方だった（2回目のレビュー）。指定が止める範囲だけを書き、まだ無いものと確かめていないものは【要確認】にした | ルール化待ち HIRANO-724 |
| 2026-12-28 | HIRANO-815 | vacuous-test | 規約とポリシーの試験が、文面を10通り壊しても1通りしか落ちなかった（Opus のレビュー）。大事な文があることと、条・項の番号が指す見出しを確かめ、26通りすべてで落ちるようにした。元の文面での修正前に失敗・修正後に通過を確認 | ルール化待ち HIRANO-767 |
| 2026-12-28 | HIRANO-834 | mutates-before-load | drive の export-consent-required が、AI結果の履歴を読み込み終える前に規約の版を上げ、履歴の 403 で先に同意の画面へ移ってボタンが消え、CI で1回落ちた（履歴の要求を版上げのあとまで止めると、同じ落ち方になる）。履歴の読み込みを待ってから版を上げる形にし、応答を 0〜4 秒遅らせても通ることを確かめた | 記録 |
| 2026-12-28 | HIRANO-736 | silent-none-fallback | 共通の読み取り自身が、JSON の `null` を「ない」と同じ null で返し、verify-app の `list`・`axe`・`durations` は形の違う result.json・run.json を黙って除いた（thermos のバグ担当のレビュー）。null は読めない入力にし、形を読み取りで確かめる | ルール化 HIRANO-736 |
| 2026-12-28 | HIRANO-736 | evidence-leaks-input-values | JSON の構文エラーの文をそのまま出し、壊れた入力の中身の一部がエラー文に載った（thermos のバグ担当のレビュー）。行と列だけを出す形にし、中身が出ないことを試験で固定した | 文章のみ: どの値が秘密かは静的に見分けられない。JSON の読み取りは共通の関数に寄せ、壊れた中身5種がエラー文に出ないことを試験で固定した |
| 2026-12-28 | HIRANO-736 | guard-misses-equivalent-forms | 失敗を空の値にする検査が、条件つきで投げるだけの catch、`.catch(console.error)`、`readInput(x).value ?? []`、代入しないままの existsSync を見逃し、逆に先に `!==` で投げる正しい書き方を落とした（thermos の2担当のレビュー）。旗の組み合わせをやめ、catch の経路をたどる判定に替えた | ルール化 HIRANO-736 |
| 2026-12-28 | HIRANO-736 | untested-branch | 引数の台帳が `argv.includes("--x")` と import 先の共通の解析の引数を見ず、bootstrap-owner・ops-kpi・verify-app などの34個が台帳にないまま通っていた（thermos の保守性担当のレビュー）。集める場所を広げ、全部に扱いを書いた | ルール化 HIRANO-736 |
| 2026-12-28 | HIRANO-736 | guard-misses-equivalent-forms | catch を経路でたどる判定に替えたとき、`io.stderr.write(error.message)` や `log = console.log` の注入のように出力するだけの関数を「知らせた」とみなし、前の版で見つけていた書き方を見逃した。0回で終わるループと switch の break も「投げた」と数えた（Opus の再レビュー2本）。経路の終わり方の一覧を返す形に替え、同じファイルの関数は中の経路までたどり、指摘の実例を試験に足した | ルール化 HIRANO-736 |
| 2026-12-28 | HIRANO-736 | evidence-leaks-input-values | recovery-reapply が途中で切れた .sql を読むと、SQLite のエラー文が引用符から先の本文をそのまま出した（Opus の再レビュー）。JSON だけを直して同じ種類の出口を見ていなかった。SQLite の種類だけを出し、本文が出ないことを試験で固定した | 文章のみ: 外部のライブラリのエラー文に入力が混ざるかは静的に見分けられない。入力を読み解く parse のエラー文は種類だけにする |
| 2026-12-28 | HIRANO-736 | untested-branch | `fuzz-release.mjs triage <JSON>` はパスを位置で受けるのに、台帳で「パスを取らない」としていた（Opus の再レビュー）。共通の読み取りに替えて試験を足し、位置で渡すパスは照合で見えないことを文書に書いた | ルール化 HIRANO-736 |
| 2026-12-28 | HIRANO-736 | guard-misses-equivalent-forms | 失敗を空の値にする検査が、finally で状態を戻すだけの正しい後始末（`loading = false`）を「打ち消している」と拒み、`return strict ? fail(error) : none()` のように三項演算子や `??` の中で空を返す関数を見逃した（Opus の再レビュー）。finally は抜ける文だけを見て、返す式は枝ごとにたどるようにし、両方の例を試験に足した | ルール化 HIRANO-736 |
| 2026-12-28 | HIRANO-736 | silent-none-fallback | branch-coverage が、渡された記録が1件も読めなくても0件の記録を書いて成功した（Opus の再レビュー）。1件も読めなければ失敗にし、壊れた記録だけのディレクトリを台帳の試験の入力にした | ルール化 HIRANO-736 |
| 2026-12-28 | HIRANO-737 | guard-misses-equivalent-forms | マージ前の再レビューで、banned-global が `["setAttribute"]`・定数の属性名・`.call`・`.bind` での `srcdoc`、型を広げた変数へのあとからの代入、`globalThis.Reflect.get`・`const { assign } = Object`、`map(Date)` を見逃し、部品の属性で渡す fetch を誤って止めた（thermos の2本と Opus）。`Reflect`・`Object` は呼び出しが解決した宣言で見分け、書き込みは名前だけで見る1つの種類にまとめた。その直しでも引用符つきキーの代入の分割代入（`({ "fetch": send } = globalThis)`）を一度見逃す形に戻し、3本の再レビューがそろって見つけたので、キーの書き方ごとの悪例を足した | ルール化 HIRANO-737 |
| 2026-12-28 | HIRANO-737 | untested-branch | banned-global の判定の分岐を1つずつ壊しても試験が通る所が、レビュー役の41件中27件、直した後の自分の確認でも99件中25件あった（Opus のレビュー）。悪例・良例を足すか、ほかの判定と重なる分岐を消し、設定した対象がすべて悪例で当たることと全ルールに悪例があることを試験で必須にした | ルール化 HIRANO-717 |
| 2026-12-28 | HIRANO-716 | single-sample-timing | drive の screen-transition が、遷移ありと遷移なしの Enter から最初の文字までの時間を1回ずつ測って 50ms の差で比べたため、Playwright の往復の揺れ（約100ms）で3回に1回落ちた（main の取り込み後の drive で発見）。Opus のレビューで、5回の最短どうしでも Playwright の往復を含むと負荷で揺れ、遷移が起きたかも見ていないと指摘された。入力欄が出るまでをページの中で測り、各回で遷移の有無を確かめる形にした。real-time-window（時間の窓を数え始める位置の誤り）とは原因が違うので別のキーにした | 記録 |
| 2026-12-28 | HIRANO-772 | vacuous-test | matrix の試験で撮り直しの偽物が常に失敗を返し、撮り直しの結果で行の判定を上書きする実装でも通った（Opus のレビュー）。撮り直しに成功を返させ、表の行が失敗のままかを見る。上書きする版で、修正前に失敗・修正後に通過を確認 | ルール化待ち HIRANO-767 |
| 2026-12-28 | HIRANO-772 | untested-branch | drive の CLI の振り分けで、名前つきの run と help の出力と継承されたキー（toString・__proto__）を試験が通していなかった（Opus のレビュー）。起動試験を足した | ルール化 HIRANO-717 |
| 2026-12-29 | #483 | docs-claims-unverified-behavior | スキルのルールに、`pnpm drive report` がファイル数と所要時間も出す、staff-navigation が5本のブランチで同じ形で落ちた、録画が遅くて位置がずれた、と確かめずに書いた（thermos のバグ担当と Opus のレビュー）。report の実装と CI のログで照合し、出る数と落ちた形に直した | ルール化待ち HIRANO-724 |
| 2026-12-29 | #483 | docs-contradicts-check | banned-global の試験が抜け道一式を求める、copy-orphans は名前を見ない、とスキルに書いたが、実装は悪例・良例の有無と、対象が悪例で当たることまでを見て、`aria-label` は verify スキルの中で見ていた（thermos のバグ担当のレビュー）。実装どおりに直し、検査の範囲は検証計画へのリンクにした | 文章のみ: 説明の文と検査の実装の一致は機械で判定できない（HIRANO-727 の検査が見るのは、写したコマンドの数値だけ） |
| 2026-12-29 | HIRANO-855 | vacuous-test | 無効なボタンでは絵が動かないことの試験が、実際のブラウザでは disabled のボタンに届かない click まで送り、押し込み（pointerdown）を止める処理を消しても通った（thermos のバグ担当と保守性担当のレビュー）。disabled のボタンには click を送らない形にした。止める処理を外した版で、修正前に失敗・修正後に通過を確認 | ルール化待ち HIRANO-767 |
| 2026-12-29 | HIRANO-855 | real-time-window | drive のアイコンの動きの見張りが、1800ms の窓を操作の前から数え、動きの長さ（最長1.5秒）との余裕が約200msしかなかった（thermos の保守性担当のレビュー）。操作の反映の後から数え、元の形に戻って止まるまで待つ形にした | ルール化 HIRANO-910 |
| 2026-12-29 | HIRANO-855 | docs-claims-unverified-behavior | docs/motion.md に「キーボードの操作では動かさない」「できた印は成功の色」と書いたが、コピーの印はキーボードでも動き、塗りのボタンの上では文字の色のままだった（thermos の保守性担当のレビュー）。範囲を限って書き直した | ルール化待ち HIRANO-724 |
| 2026-12-29 | HIRANO-855 | replay-needs-reset | 共通フォームの版の欄だけ、コピーの前に前の結果を消さず、2回目からチェックの絵が動かなかった（thermos の2本のレビュー）。コピーの始めに消し、3回続けて押す試験を足した | 記録 |
| 2026-12-29 | HIRANO-847 | registry-omission-compiles | 文章の機能を Worker の表に登録し忘れても、別の機能の定義と Fixture を組で書き違えても、`satisfies Partial<Record<…>>` の表では型検査を通った（thermos の2担当と Opus のレビュー）。`TextFeatureId` の全部を必須にした表へ分け、機能の ID から定義を引く形にして、どちらも型エラーになることを確かめた | ルール化 HIRANO-847 |
| 2026-12-29 | HIRANO-847 | untested-branch | Worker の受付の入力の判定を常に true に変えても、劇脚本の出力の上限を 1024 に変えても、ルートの試験が通った（Opus のレビュー）。登録した機能ごとに判定と上限を固定値で照合する試験を足し、変えると落ちることを確かめた | ルール化 HIRANO-847 |
| 2026-12-29 | HIRANO-852 | docs-claims-unverified-behavior | チャットの設計書が、いまの受付・実行・取り消し・削除を「そのまま使う」と書いたが、別の機能の実行に Run を取られる、結果不明の Run が `running` に残って会話が固まる、`deletion_jobs` を読む側が全行をアカウント削除とみなす、月の途中の上限変更が使った人の受付を止める、が実装にあった（Opus のレビュー3本）。1つずつ実装を読み、使える・直すを書き分けた | ルール化待ち HIRANO-724 |
| 2026-12-29 | HIRANO-863 | vacuous-test | 期限切れの本文を消す処理の試験が、入力・結果・下書きを同じ件数でしか用意せず、続けるかの判定の2つ、延長待ちの園の照合、削除の記録の確認を消しても通った。ランダムに重ねる試験も、延長待ちを1度も通っていなかった（Opus のレビュー、修正前に失敗・修正後に通過を確認） | ルール化待ち HIRANO-767 |
| 2026-12-29 | HIRANO-863 | docs-claims-unverified-behavior | 期限切れの本文を消す処理を足したのに、チャットの設計書に「いまは物理削除されていない」が残った（Opus のレビュー） | ルール化待ち HIRANO-724 |
| 2026-12-29 | HIRANO-863 | endless-wait-keeps-data | 実行待ちの Run の入力を「終わったら消す」としたが、同意の撤回や退園で実行できない Run は実行待ちへ戻り続け、期限切れの本文が残り続けた（Opus のレビュー） | 記録 |
| 2026-12-29 | HIRANO-863 | recovery-misses-cancellation | 期限切れの本文を物理削除に変えたが、復旧の手順が保持期間の短縮の取り消しを当て直さず（最初の直しは、取り消しのあとに別の予約があると見落とした）、戻したあとの定時処理が園の残すと決めた本文を消した（Opus のレビュー） | 記録 |
| 2026-12-29 | HIRANO-848 | untested-branch | 共通にした作成画面で、受付不明の解除、権限の喪失、引き継ぎの後始末などの分岐に試験が届かず、変更した分岐の検査が 88.2% で止めた（CI と Opus のレビュー）。2つの定義で同じ操作を通す試験を足し、後始末や判定を消すと落ちることを確かめた | ルール化 HIRANO-717 |
| 2026-12-29 | HIRANO-848 | undeclared-id-overlap | 作成画面の定義で、入力と出力に同じ名前を付けると同じ id の欄が2つできるのに、型検査を通った（Opus のレビュー）。出力と同じ名前の入力を型で受け付けないようにし、付けるとコンパイルが落ちることを確かめた | 一回限り |
| 2026-12-29 | HIRANO-848 | unread-definition-passes | 画面一覧の生成が、作成画面の定義の文言を正規表現で読めないとき、空のまま成功した（Opus の保守性のレビュー）。見出し・項目名・ボタン名のどれかを読めなければ失敗にし、悪例の試験を足した | 一回限り |
| 2026-12-29 | HIRANO-820 | unsaved-text-treated-as-saved | 再読込の前に残した編集を消す判定を、保存済みの本文でなく入力中の本文と比べた。同じ本文を書いて保存の前に戻すと、反映も破棄もしていない編集が消えた（Opus のレビュー）。保存済みの本文と比べるようにし、誤りを戻すと property 試験と画面の試験が落ちることを確かめた | 記録 |
| 2026-12-29 | HIRANO-820 | docs-claims-unverified-behavior | 未保存の判定の意味を変えたのに、「保存値との差」と説明する検証の文書と、シナリオの一覧を直していなかった（Opus の保守性のレビュー）。関数名と説明の両方で、残した編集を数えるかを分けて書いた | ルール化待ち HIRANO-724 |
| 2026-12-29 | HIRANO-905 | unready-frame-counted | 絵が「動かない」ことの画面の検査が、Jelly が SVG を組み替える前の1フレームを動きに数え、CI の drive が落ちた（Opus のレビューと CI）。準備の済んだ絵だけを数える形にし、CPU を6倍遅くした12回で、修正前は12回失敗・修正後は0回を確認 | 一回限り |
| 2026-12-29 | HIRANO-905 | vacuous-test | 「一度動いて止まる」の検査が、くり返す絵と止まらない絵を通し、「消えたらくり返しも止まる」の試験は、タイマーが残っても絵が無いので必ず通った（Opus のレビュー2本）。回数と静止、残ったタイマーを見る形にした。くり返す版・止まらない版・後始末のない版で、修正前に失敗・修正後に通過を確認 | ルール化待ち HIRANO-767 |
| 2026-12-29 | HIRANO-905 | docs-claims-unverified-behavior | docs/motion.md に動きの長さを「1.2〜1.5秒」と書いたが、使う絵の実際は約1.1〜1.7秒だった。空の案内が絞り込みの0件でも動くことも書いていなかった（Opus のレビュー2本） | ルール化待ち HIRANO-724 |
| 2026-12-29 | HIRANO-837 | wording-swap-widens-gate | 範囲の言い換えで「Core 6着手可」を「最初のリリースの実装着手可」にし、増やした9つの着手まで Phase 0 の合格の後と読める文にした（Opus のレビュー）。元の文に戻し、9つの着手の順番は別の要件を指すようにした | 一回限り |
| 2026-12-29 | HIRANO-837 | overattributed-decision | 本人が決めたのは最初のリリースの範囲だけなのに、評価の件数の扱いにも「本人決定」と付けた（thermos の保守性のレビューと Opus のレビュー）。件数の文から外し、決定索引に本人が決めた範囲を書いた | 一回限り |
| 2026-12-29 | HIRANO-837 | phase-label-hides-acceptance | 園マニュアルAI を最初のリリースに入れたのに、文書の権限の試験（T-RAG-01）が Phase 列の P3 のせいで受入から外れて読めた（thermos と Opus のレビュー）。受入から外さないと08と11に書いた | 一回限り |
| 2026-12-29 | HIRANO-850 | overattributed-decision | 発達サポートの確認を「この警告とは別に毎回出す」ことと、絵本ソムリエに検索の欄を出さないことを、本人が決めた文と分けずに書いた（thermos と Opus のレビュー）。本人が決めた範囲と、そこから導いた範囲を分けた | 文章のみ: どこまでが本人の決定かは、元のカードと読み比べないと分からず、語の検査では当てられない |
| 2026-12-29 | HIRANO-850 | enumerated-id-copies | 増やした7つの id を要件の5つの文書に並べ、App を足すたびに全部を直す形にした（thermos の保守性のレビュー）。決定索引・05・06は core6 の表への参照にした | 一回限り |
| 2026-12-29 | HIRANO-850 | contract-notes-implementation-state | 契約の操作の説明に「実装の機能一覧に入るまで400」と書き、同じ扱いのほかの操作には書かなかった（thermos と Opus のレビュー）。契約から消し、変更記録に断る操作をまとめた | 一回限り |
| 2026-12-29 | HIRANO-850 | unlisted-open-questions | 絵本が1冊も確かめられないときの扱い、月の停止額で検索を止めるか、相談先の文面が決まっていないのに、決まりの節がそう書いていなかった（thermos と Opus のレビュー）。決まっていないことと、決めるイシューを書いた | 一回限り |
| 2026-12-29 | #538 | conflated-state-kinds | 園マニュアルAI の試しの表で、まだ呼んでいない質問を「正しいページが見つからなかった」と数え、途中で止めると「合格線に届いていない」と出た（2つの Opus のレビュー、再現済み）。まだの質問は結果を null にし、残っている間は合否を出さない形にした | 文章のみ: まだ・外れ・当たりの区別は集計ごとの意味の判断で、静的に見つけられない。途中で止めた記録から表を作る試験で確かめる |
| 2026-12-29 | #538 | docs-claims-unverified-behavior | 手順の文書に「途中で打ち切らない」と書いたが、実際は100秒で打ち切っていた。時間切れの回の秒数と回数も残らなかった（2つの Opus のレビュー）。待つ時間を300秒にし、結果が分からなかった回数と理由を表に出し、文書を実際の動きに合わせた | ルール化待ち HIRANO-724 |
| 2026-12-29 | #538 | vacuous-test | 探し方の定数（珍しさ・長さ・頭打ち・語数の上限）や集計の行を壊しても、試験がすべて通った。「落ちた実行の印を片付ける」試験も、落ちた実行を作っていなかった（Opus の保守性のレビュー）。順位と語数、表の行を期待値で照合する試験にし、41か所を1つずつ壊して、直した試験で修正前に失敗・修正後に通過を確認した | ルール化待ち HIRANO-767 |
| 2026-12-29 | #538 | duplicated-ast-helpers | 表の1行を組み立てる関数と、文字列の配列の判定を、既にある補助関数と同じ中身で書いた（既存の重複検査と Opus のレビュー）。表の行は scripts/markdown-table.mjs にまとめ、配列の判定は消した | ルール化 HIRANO-729 |
| 2026-12-29 | #538 | cache-key-scope | 料金のかかる呼び出しを使い回すかを決める照合値に、AI へ送らない採点用のデータが入り、結果を変えるモデルと探し方の設定が入っていなかった。印を1つ直すだけで全部払い直しになり、設定を変えると古い答えを新しいページ番号で読んだ（Opus のレビュー、再現済み）。呼び出し1回ごとに、実際に送る中身のハッシュを使う形にした。2回目のレビューで、スキャンのハッシュにまだ送らない正しい文字と画像の名前が入っていたので、画像の中身だけにした | 記録 |
| 2026-12-29 | #538 | failed-step-blocks-rest | 順番に呼ぶ処理で、1つの要求が 400 で断られると毎回そこで止まり、後ろの呼び出しへ一生進めなかった（Opus のレビュー、再現済み）。要求の形を断られたスキャンだけを飛ばして先へ進み、最後に知らせる形にした。質問の呼び出しは、残高不足も同じ 400 で返るので、断られたらその場で止める | 記録 |
| 2026-12-29 | #538 | budget-gate-ignores-spent | 始める前の費用の確認が、すでに使った額を足さずに見積もりだけを上限と比べ、途中で必ず止まる実行を始めた（2つの Opus のレビュー、再現済み）。使った額と残りの見積もりの合計で判断する形にした | 記録 |
| 2026-12-29 | HIRANO-851 | vacuous-test | 表を作り直す migration の試験が行と残り物の表だけを見て、索引の作り直しを1つ消しても通った。運営の停止の試験は、監査の「再開」が「停止」と残っても通った。画面のシナリオは、準備中のカードを画面から集めるので、カードが消えても通った（thermos の保守性のレビュー）。索引とトリガーの一覧、監査の操作名、機能一覧の全 id との照合を足し、修正前に失敗・修正後に通過を確認した | ルール化待ち HIRANO-767 |
| 2026-12-29 | HIRANO-851 | enumerated-id-copies | 増やした7つの id を試験の6か所に写し、App を開くたびに7本の PR が同じ行を直す形にした（thermos の保守性のレビュー）。機能カタログから組み立て、告知の試験は試験の中の小さい一覧にした | 文章のみ: 写しか、固定すべき期待値（migration の時点の id、機能カタログの正本の照合）かは試験ごとの判断で、機械では分けられない。機能カタログの全件で回す試験は、id を書かず CORE6_FEATURE_IDS か CORE6_MANIFEST から組み立てる |
| 2026-12-29 | HIRANO-851 | docs-claims-unverified-behavior | 検証の手順に「Enter を押してもホームのまま」と書いたが、無効なボタンにはフォーカスが移らず、Enter は届いていなかった（thermos の保守性と Opus のレビュー）。ボタンが無効なことと、カードにリンクがないことを根拠にした | ルール化待ち HIRANO-724 |
| 2026-12-29 | HIRANO-851 | widened-check-narrow-reader | 下書きと共有の DB の制約を7つの id に広げたのに、書き出しの読み取りは4つの id しか通さず、1行でも入ると書き出し全体が失敗した（Opus のレビュー）。書き出しは文章の App の全部を読み、読み方のない本文もそのまま出す形にした | 記録 |
| 2026-12-29 | #542 | lifecycle-gap-in-contract | 園マニュアルの契約に、公開していない版を捨てる操作、原本を置き終えた印、取り出したページの総数、消している途中の版の状態が無く、上限に届くとやり直せず、途中までの版を完成として公開できた（Opus の3人のレビュー。画面でなく契約の抜けなので dead-end-state と分けた）。操作と項目を足し、状態と操作の表を manual.md に置いた | 記録 |
| 2026-12-29 | #542 | lossy-concurrent-save | 園マニュアルの文字の保存に更新の番号が無く、遅れて届いた最初の保存が、料金を払って読み取った文字を空で上書きでき、確かめたあとに直された文字をそのまま公開できた（Opus の3人のレビュー）。ページと版に番号を足し、違えば409にした。空の送り直しが白紙の確認を兼ねる形も直し、確かめた印を分けた | 記録 |
| 2026-12-29 | #542 | shared-endpoint-bypass | スキャンの読み取りの条件（読み直しの確認、1日の上限、停止の額）を専用の操作にだけ書き、応答の run_id を共通の再生成へ渡すと素通りできた。答えを Artifact にしないと書いても、履歴の結果の番号を getArtifact に渡せば全文が返る作りだった（Opus のレビュー）。run_id と結果の番号を返さず、共通の操作では404と、通られる側の操作にも書いた | 記録 |
| 2026-12-29 | #542 | omitted-spec-exception | 「渡した版の記録が無い答えは出さない」を契約へ写したとき、「見つかりませんでした」は出すという例外を落とし、検索で0件の質問が毎回隠れる形になった（Opus の2人のレビュー）。例外を契約と表の両方に書いた | 記録 |
| 2026-12-29 | #542 | norm-text-copies | 正本を manual.md に決めたあとも、設計書・01・開発の文書に同じ決まりの全文を残し、README だけ公開の条件が1つ抜けた（Opus の保守性のレビュー）。写しを消して参照にした | 記録 |
| 2026-12-29 | #542 | decision-misattributed | 要件の「本人決定」の見出しの下に、実装側が決めた容量と未回答の質問の決まりを並べた（Opus の保守性のレビュー）。本人が選んだ3つだけを見出しの下に残した | 記録 |
| 2026-12-29 | HIRANO-870 | untested-branch | 上限の文を選ぶ関数の数え方と境界を壊しても、画面の試験は契約が先に通すため全部通った（Opus のレビュー）。上限ちょうどと1文字超えを関数に直接渡す試験を足し、UTF-16 の数え方と `>=` に壊すと落ちることを確かめた | ルール化 HIRANO-717 |
| 2026-12-29 | HIRANO-870 | label-spelled-per-message | 上限の文だけを共通の関数にし、空のときの文は項目名をもう一度書いて6か所に残した（Opus の保守性のレビュー）。項目名と上限から両方の文を作る関数にまとめ、画面の項目名と文の項目名が違うと落ちる試験を足した | 記録 |
| 2026-12-29 | HIRANO-872 | duplicated-ast-helpers | 待つだけの補助関数を、sse-recovery.mjs にあるのに確認の道具へ書き直し、CI の Root tests が落ちた（既存の重複検査と Opus のレビュー）。scripts/sleep.mjs にまとめた | ルール化 HIRANO-729 |
| 2026-12-29 | HIRANO-872 | placeholder-config-in-command | 本人の手順が、1回目の deploy のあとに設定を仮の値へ戻す手順書を指したまま、2回目の deploy を書いており、書いてあるとおりに進めると2回目が検査で止まる形だった（Opus の保守性のレビュー）。戻すのは最後だと書いた | 文章のみ: 手順の途中で設定が仮の値に戻っているかは、リンク先の手順と順に読み合わせないと分からず、語の検査では当てられない。仮の値のままの deploy は scripts/cloudflare-dev.mjs が既に止める |
| 2026-12-29 | HIRANO-872 | underspecified-verdict-rules | 確認の道具が、書いている間に deploy を見ていないのに「deploy しても切れない」を OK と出し、無人の返事がまだ書いている途中なら NG と出した。NG のときの次の行動も文書の中で食い違った（Opus のレビュー2本、偽サーバで再現済み）。再レビューでは、障害の 503 を「入口が開いている」、送信0回を「二重の送信」と出す経路も見つかった。確かめられなかった行を「未確認」にして、結果ごとの行動を表に1つにした | 文章のみ: 何を見たら確かめたと言えるかは測定ごとに違い、型や lint で一般に書けない |
| 2026-12-29 | HIRANO-872 | vacuous-test | DB の回数の試験が、実際の呼び出しでなく予定の数を足した値どうしを比べ、呼び出しを増やしても通った。CPU の負荷の試験は、負荷を消しても通った。確認の道具の試験も、30秒・文字数・DB の回数・CPU の判定を消して通った（Opus のレビュー2本）。偽の DB で実際の回数を数え、使った CPU 時間を測り、行ごとに落ちる結果を1つずつ返す偽サーバにした。数えない呼び出しを60回足す・負荷を消す・道具の判定を1つずつ消す変異で、修正前に失敗・修正後に通過を確認 | ルール化待ち HIRANO-767 |
| 2026-12-29 | HIRANO-872 | copy-change-missed-references | 無料プランの DB の上限を50回から1,000回に直したのに、案の比較表の「上限に近い」と、別の設計書の「公式ページは開けない」「50回を超えると失敗する」を直し漏らした（Opus のレビュー2本） | 文章のみ: 数字を変えたときに、その数字から出した結論まで古くなったかは意味の判断が要り、文字列の一致では検出できない |
| 2026-12-29 | HIRANO-872 | password-follows-redirect | 確認の道具が転送を自動で追い、別の送信先へ転送されるとメールとパスワードをそのまま送り直した。http の URL も受け付けた（Opus のセキュリティのレビュー、307 で再現済み）。転送は止め、開発環境の固定 URL と手元だけを受け付ける形にした | 記録 |
| 2026-12-29 | HIRANO-844 | vacuous-test | 言葉変換の依頼文の試験が「脅す言い方」などの語の有無だけを見ていて、禁止を許可に逆転しても、決まりを消しても通った。見本の禁止語も「みんなもうはいたよ」などのよくある言い方を見逃した（Opus のレビュー）。依頼文を全文で照合し、見逃した言い方を反例に足し、依頼文と見本を14通りに壊すと前の試験はすべて通り、直した試験はすべて落ちた。直した試験で修正前に失敗・修正後に通過を確認した | ルール化待ち HIRANO-767 |
| 2026-12-29 | HIRANO-844 | enumerated-id-copies | 文字の欄だけの機能の id を試験3か所に写し、次の App を足し忘れても試験が通る形にした（thermos の保守性のレビュー）。TEXT_FIELD_FEATURE_IDS で回す形にした | 文章のみ: 写しか、固定すべき期待値かは試験ごとの判断で、機械では分けられない。文字の欄だけの全機能で回す試験は、id を書かず TEXT_FIELD_FEATURE_IDS で回す |
| 2026-12-29 | HIRANO-913 | single-sample-timing | drive の screen-transition が、遷移ありと reduce の Enter から入力欄が出るまでを5回ずつ測って最短どうしを 50ms の差で比べたため、CI で落ちた（#545。最短 307ms と 213ms）。時間のほとんどは画面の読み込みと2回の API の待ちで、CPU が足りないと動きの描画がその処理と CPU を取り合い、遷移ありの方が大きく伸びる（CPU を1つに絞ると差の中央値が 13ms から 48ms に開き、手元でも3回に1回落ちた。CI の失敗も同じ原因とみられる）。回数を増やす・最短を取る直し方では防げなかった。動きの再生を止めたまま打てるかを見る形にし、測った経過時間どうしの比較・引き算・割り算を scripts/drive-timed-comparison.mjs で止めた（直す前のシナリオで検査が失敗、直した後に通過を確認） | ルール化 HIRANO-913 |
| 2026-12-29 | HIRANO-913 | guard-misses-equivalent-forms | 測った時間どうしの比較を止める検査の最初の形が、配列の `every` に渡した関数の引数、変数のキーへの代入、`-=`、プロパティに入れた関数の戻り値を見逃し、逆に、時間と上限を組にした表の `for...of`、件数を返す関数どうし、並べ替えの比較関数を誤って止めた（Opus のレビュー、実行して確認済み）。全部を止める・止めない試験の例に足し、見逃すと分かっている書き方も試験に置いた | 文章のみ: 名前で値を追う近似で、書き方を網羅する機械化はできない。見逃す書き方は tests/drive-timed-comparison.test.mjs に置いた |
| 2026-12-29 | HIRANO-913 | real-time-window | screen-transition の動きの見張りが開始から2秒で打ち切り、CPU を6倍遅くして5本同時に回すと、読み込みだけで2秒を使って4本落ちた。素早く2回押す確認も、200ms の動きの間に2回目を押せるかに頼っていた（自分のくり返し確認と Opus のレビュー）。見張りは操作が済んだ時点から数え、2回押す確認は動きの再生を止めて行う形にした（同じ条件で5本中1本の成功から5本とも成功になった） | ルール化 HIRANO-910 |
| 2026-12-30 | HIRANO-769 | unkeyed-source-address | main の取り込みでログインの回数制限（HIRANO-818、10秒に3回）が入り、Native のログインの試験が送信元 IP を付けずに5回ログインしたため、4回目以降が 429 になり、ログイン関数が状態を確かめずに Token なしで進んで `slice` の TypeError で落ちた（取り込み後の pnpm test:api）。要求に `nextSourceAddress()` を付け、ログイン関数が期待する状態を確かめて応答の本文を出すようにした。修正前は単体の実行で2件が「ログインの応答: SIGN_IN_RATE_LIMITED、429 !== 200」で失敗、修正後は8件通過 | 記録 |
| 2026-12-30 | HIRANO-769 | allowlist-misses-flow-step | iOS の操作表を「生成して下書きを作る」までで作り、同じ画面で続けて行う下書きの編集の保存（PUT /drafts/:id）・読み込み・版の復元を入れなかった。drive の ios-native-bridge も生成直後の下書きまでしか操作せず、Mac の Simulator で件名を直して初めて「保存結果を確認できません」と分かった。操作表に3操作と PUT を足し、drive に件名の編集→保存→読み込み直しを足した。修正前は drive が「page.waitForResponse: Timeout 30000ms」で失敗、修正後は成功 | 記録 |
| 2026-12-30 | HIRANO-769 | risk-list-not-updated | 操作表に下書きの上書き（PUT）と巻き戻しを足したのに、ADR-050 のリスクの項は操作の数を書き換えただけで、XSS から書き込めるものが増えたことと、iOS では画面のエラーの送信が届かないことを書かなかった（Opus のレビュー）。リスクと表にない画面の一覧に書き足した | 記録 |
| 2026-12-30 | HIRANO-769 | numeric-param-as-identifier | 版の復元の version を汎用の識別子の形で通し、`1.5` や `abc` も Native まで届いた（Opus のレビュー、API が 400 で止めるので実害なし）。パスの値に positive-integer の種類を足し、TS・Swift の両方で9桁までの正の整数だけを通すようにした。修正前は `1.5`・`01` などが Bridge を通り、修正後は transport の試験と XCTest で拒否 | 記録 |
| 2026-12-30 | HIRANO-769 | middleware-order-untested | API の前処理の順（メンテナンス → health → 送信元の判定 → 版の下限）を取り込みで決めたのに、順を固定する試験がなかった（Opus のレビュー）。メンテナンス中は送信元の判定より先に 503、health は送信元の判定を通らない、ブラウザの印つきの Native の要求は版の下限より先に 400、の試験を足した | 記録 |
| 2026-12-30 | HIRANO-769 | generator-unchecked-field | Swift の表の生成器が method とパスの値の種類を表で照合せず、未知の値をそのまま Swift に書き出していた。Linux の --check は通り、Mac でコンパイルするまで気づけない（Opus のレビュー）。mapped() で照合し、未知の method・種類・引数を試験で拒否 | 記録 |
| 2026-12-30 | HIRANO-771 | placeholder-config-in-command | 通知の試しの手順が、`account_id` が仮の値のままの設定で wrangler を実行させる形で、書いてあるとおりに打つと失敗した（Opus のレビュー、偽の API で再現済み）。外部の環境へ wrangler を実行させる文書に、設定の戻し方（git checkout）が無いと落ちる試験を足した | ルール化 HIRANO-771 |
| 2026-12-30 | HIRANO-771 | trial-steps-collide | わざと失敗させる試しを続けて行うと、アプリを止める試しの間は定期処理が何もせず、定期処理の失敗の知らせが鳴らないことを書いていなかった（Opus のレビュー）。1行ずつ元に戻してから進むことと、試してよい時間帯を書いた | 記録 |
| 2026-12-30 | HIRANO-771 | unwatched-failure-path | 知らせる条件が、途中で打ち切られた回（結果の行も応答の status も残らない）と、受付の直後に落ちた AI の実行を数えていなかった（Opus のレビュー）。`$workers.outcome` の条件と MON-7 を足し、試験に当てた | 記録 |
| 2026-12-30 | HIRANO-771 | vacuous-test | 知らせの条件の試験が、SQL から Worker や account の絞り込みを消しても、範囲を広げても通った（Opus のレビュー）。5つの条件すべてに、ほかの Worker・account・範囲の外の行を当て、表の範囲と SQL を照合する形にし、修正前に失敗・修正後に通過を確認 | ルール化待ち HIRANO-767 |
| 2026-12-30 | HIRANO-771 | docs-claims-unverified-behavior | 試験が Cloudflare の付ける列を組み立てているのに「実際のログの行に当てる」と書き、直した後も2時間は条件を満たすこと、名前が違うと0件のまま鳴らないこと、止めた後すぐ Mute を外すと鳴ることを書いていなかった（Opus のレビュー） | ルール化待ち HIRANO-724 |
| 2026-12-30 | HIRANO-771 | checkout-path-from-subdirectory | 設定の実値を戻す `git checkout -- apps/api/…` を、`apps/api` で作業する手順の中に書いていたため、そのまま打つと失敗して実値が残る形だった。既存の5つの文書も同じだった（Opus の2回目のレビュー、写しのリポジトリで再現済み）。どこで打っても効く `:/apps/api/…` に直し、旧い形を落とす試験にした | ルール化 HIRANO-771 |
| 2026-12-30 | HIRANO-771 | vacuous-test | 文書から読み取る試験が、言い回しが変わって読み取れなくなっても `undefined` の宛先を呼んで通り、受付の直後の失敗の条件は手書きの行にしか当てていなかった（Opus の2回目のレビュー）。読み取れなければ場所を示して落とし、実際の Worker の出力に当てる形にし、修正前に失敗・修正後に通過を確認 | ルール化待ち HIRANO-767 |
| 2026-12-30 | HIRANO-771 | docs-claims-unverified-behavior | 1回の失敗が1行に数えられることと、キーの無い行が条件から外れることを、確かめ方を書かずに前提にしていた。届かないと判断するまでの時間も短く書いた（Opus の2回目のレビュー） | ルール化待ち HIRANO-724 |
| 2026-12-30 | HIRANO-867 | vacuous-test | 共有の解除の API が `delete_after` に書く日数を30日から3日に変えても、試験が全部通った。試験の補助がアプリの定数から日付を作り、API が書いた値を見ていなかった（thermos の保守性と Opus のレビュー）。API で解除して30日後の定時処理まで通す試験を足し、日数は試験に直接書いた。日数を3日に壊した状態で、修正前に失敗・修正後に通過を確認 | ルール化待ち HIRANO-767 |
| 2026-12-30 | HIRANO-867 | mirrored-domain-exception | 「延長は公開中の共有だけに効く」という決まりを、保持期間の適用と期限切れの削除の両方の SQL に書き、片方だけ変えると延びるはずの共有を消す形にした（thermos の保守性のレビュー）。削除の側から外し、適用が終わるまで待つ形にした | 記録 |
| 2026-12-30 | HIRANO-867 | motivating-case-missing | 復旧の試験が、保持期限の前の共有を直接消すという、定時処理では起きない状態を作り、解除の当て直しが要る理由を示していなかった（thermos の保守性のレビュー）。延長の適用で公開中に戻る場面に書き直した | 記録 |
| 2026-12-30 | HIRANO-910 | vacuous-test | drive の実時間の上限を外したときに代わりの確認を置かず、reduced-motion のピルの透明度を 1.5 秒に、離脱確認の見出しの退場を 1 秒に延ばしても、シナリオが通った（Opus のレビュー）。遅れを含めた動きの長さをブラウザの動きの一覧から読んで照合した。直したシナリオで修正前に失敗・修正後に通過を確認した（アプリを上の2通りに壊すと、レビュー前のシナリオは成功、直したシナリオは失敗） | ルール化待ち HIRANO-767 |
| 2026-12-30 | HIRANO-910 | guard-misses-equivalent-forms | シナリオの待ち時間が「決めた長さ」かを構文木で推論する検査が、`evaluate` の引数、後から代入する変数、メソッド、配列の `map` を経た長さを見逃した（Opus のレビュー、実行して確認済み）。推論をやめ、時計を使う API を共有の部品以外で値によらず止める形にした | 文章のみ: 書き方の網羅は機械化できない。値を推論する検査を書く前に、API ごと共有の部品に閉じ込められないかを考える |
| 2026-12-30 | HIRANO-910 | rule-message-misdirects | 時間の窓の検査の案内が、最初に `runAndArm` を勧めた。これを使うには検査が止める自前の見張りが要り、決めた長さの待ちの置き換え先 `letTimePassAfter` は案内になかった（Opus と thermos の保守性のレビュー）。用途と入口の対応を文言に書いた | 文章のみ: 案内どおりに直せるかは、案内の形を実際に書いてみないと分からない |
| 2026-12-30 | HIRANO-910 | copy-change-missed-references | シナリオの判定（400ms 以内に消える、最長 600ms）を変えたのに、検証の機能一覧の説明が古いまま残った（Opus のレビュー）。2か所を直した | 文章のみ: 判定の数値と説明の文の対応は意味の照合が要る |
| 2026-12-30 | HIRANO-912 | vacuous-test | 作成画面の誤りの文の試験が、イラストの個人情報の注意書きとの結び付きを消しても、どの欄か分からない誤りでフォーカスを移さなくしても通り、位置を測るシナリオは CI で回る幅 1280 しか見ていなかった（thermos の保守性のレビュー）。結び付きとフックを通す試験を足し、シナリオが自分で幅 320・768・1280 を測る形にした。壊した状態で、修正前に失敗・修正後に通過を確認 | ルール化待ち HIRANO-767 |
| 2026-12-30 | HIRANO-912 | unmeasured-layout-state | 横に並ぶ欄の1つに誤りの文が出ると、隣の欄まで縦に伸びた（劇の幅 768 で 74→114px。thermos の2本と Opus のレビュー）。欄の行と文の行を並びで共有し、`ai-compose-check-focus` が、文の出る前後で全部の欄の高さを比べる | ルール化 HIRANO-912 |
| 2026-12-30 | HIRANO-912 | measure-during-animation | 誤りの文の位置を測るシナリオが settleMotion を呼ばずに測っていた（thermos の保守性のレビュー）。測る前に呼ぶ | 文章のみ: 測る位置が動くかは画面ごとの判断が要る。決まりは runtime.md の Drive の節にある |
| 2026-12-30 | HIRANO-912 | design-constant-copies | 下のタブバーが隠す高さの計算式を styles.css と compose-screen.css の両方に書いた（thermos の保守性のレビュー）。`--bottom-navigation-clearance` の1つにし、計算の部品をほかの CSS が直接使うと落ちる試験を足した | ルール化 HIRANO-912 |
| 2026-12-30 | HIRANO-916 | shard-estimate-gap | drive のシナリオを19本足したのに所要時間の表 `scripts/drive-durations.json` に書かず、組の見積もりが実際より軽いまま CI の時間切れに近づいた（#547 の CI で13分の上限に当たって分かった）。表にないシナリオがあると落ちる試験と、いちばん遅い実行機でどの組も上限に収まるかを表から計算する試験を足し、直す前の表と2組の設定でそれぞれ落ちることを確かめた | ルール化 HIRANO-916 |
| 2026-12-30 | HIRANO-916 | docs-claims-unverified-behavior | 所要時間の表を更新する手順が、読み込む表そのものへ `>` で書く形で、シェルが先に表を空にするため必ず失敗していた（916 で実行して分かった）。`durations` に `--out` を足し、書き出しを試験した | ルール化待ち HIRANO-724 |
| 2026-12-30 | HIRANO-916 | single-sample-timing | 所要時間の表の更新が、1回の run の秒で置き換え、複数回渡しても最後の1件だけを使った。速い実行機の回で更新すると、時間切れの見込みの検査が通るのに実際は上限を超える（Opus のレビュー）。表にあるシナリオは3回以上測ったときだけ中央値で置き換え、2回では変わらないことを試験した | ルール化 HIRANO-916 |
| 2026-12-30 | HIRANO-916 | noop-reported-success | 渡した run でシナリオが失敗しているか `--axe` 付きだと、`durations` が表に足さないまま終了コード0で終わった（Opus のレビュー）。表にないシナリオが残れば、名前と要る実行を出して失敗する形にした | 記録 |
| 2026-12-30 | HIRANO-916 | untested-branch | `durations` が表の漏れで失敗するところに、コマンドから通す試験がなく、呼び出しを消しても通った（修正後の再レビュー、Opus）。シナリオの一覧を引数にし、足せない・足せた・回数が足りないの3つを通す試験を足し、消すと落ちることを確かめた | ルール化 HIRANO-717 |
| 2026-12-30 | HIRANO-864 | leaving-screen-refetches | ログアウト中の確かめ直しを受けずに返すだけにしたので、設定画面が残り、端末の後片付けが遅いと401の園の一覧を取り直し続けた（1.5秒で152〜164回。thermos のレビュー）。ログアウト中は「確認中」へ替えてカードを外す。後片付けを止めたまま一覧の要求が1回だけなのを確かめる試験を足した | 記録 |
| 2026-12-30 | HIRANO-864 | missing-symmetric-guard | 遅れた401からログアウトの文を守る直しを読み込みにだけ入れ、同意の撤回とアカウント削除の401は、期限切れの文で上書きしたままだった（thermos と Opus のレビュー）。操作の401も markSessionExpired に通し、両方の順で確かめる試験を足した | 文章のみ: 401 を受ける枝がどれかは、呼び出しごとの意味を読む必要がある |
| 2026-12-30 | HIRANO-864 | message-in-two-places | 離れる理由の文を引数と ref の両方で運び、どちらが出るかを読み手が追う必要があった（thermos の保守性のレビュー）。ref の1つにした | 記録 |
| 2026-12-30 | HIRANO-864 | vacuous-test | 端末の下書きを消す処理を外しても、ログアウトの試験が全部通った（Opus のレビュー）。下書きを保存してからログアウトし、0件と利用者の印なしを確かめる試験を足した。ログアウトせずに期限切れだけが起きる経路も、処理を消して通ったので試験を足した。コードを14通りに壊した状態で、修正前に失敗・修正後に通過を確認 | ルール化待ち HIRANO-767 |
| 2026-12-30 | HIRANO-864 | floating-rejection | シナリオが応答を待つ Promise を作ったまま、先に別の手順を待っていたので、その手順が落ちると応答の時間切れが受け手のない失敗になった（thermos のレビュー）。Promise.all で一緒に待ち、止めた通信は finally で放す | 文章のみ: 待つ順は手順ごとの判断が要る |
| 2026-12-30 | HIRANO-642 | normalized-match-shows-raw | 出典の照合は整えた URL で行うのに、返す下書きには AI が書いた文字が残り、`https:b.example/x` のような崩れた URL が照合を通って画面では別の場所へ開きえた（Opus のレビュー）。照合する関数が、保存した URL に置き換えた下書きを返す形にした | 記録 |
| 2026-12-30 | HIRANO-642 | estimate-omits-continuation | 検索が途中で止まったときに続きを2回まで頼むのに、予約の上限の見積もりは出力を1回分しか数えていなかった（Opus のレビュー）。3回分にし、送信ごとに出力を積む計算で下回らないことを試験にした | 記録 |
| 2026-12-30 | HIRANO-642 | vacuous-test | 検索の費用を予約の見積もりへ渡さない、続きのたびに時間の上限をやり直す、応答の上限を戻す、途中の割増を捨てる、の4つを壊しても試験が通った（Opus のレビュー）。修正前に失敗・修正後に通過を確認（4つとも壊して試験が落ちることを見た） | ルール化待ち HIRANO-767 |
| 2026-12-30 | HIRANO-642 | guard-misses-equivalent-forms | 停止の案内が画像だけを前提にしていないかを見る試験が、利用規約の第10条と利用状況のカードの同じ意味の文を見ていなかった（Opus のレビュー）。見る場所を手で足す一覧をやめ、画面・API・契約のソースの文を構文木で全部集めて照合する形にした。直す前の試験は、ホームの見出し（今月は画像を止めています）も見逃していた。同じ意味の新しい言い回しは、正規表現に足すまで見逃す | ルール化 HIRANO-642 |
| 2026-12-30 | HIRANO-642 | docs-claims-unverified-behavior | 検証の文書が、費用の見積もりを上限と書き、まだ使っていない読み取りの関数を画面とサーバーの両方が使うと書いていた（Opus のレビュー）。見積もりを超える2つの場合と、最初の App で直す読み取りの場所を書いた | ルール化待ち HIRANO-724 |
| 2026-12-30 | HIRANO-825 | unmeasured-layout-state | 運営画面の園の表に列を足すと、幅 1024 で園名と ID の列が 135px から 59px につぶれ、園名が縦に並んだ（Opus のレビュー）。園の列に最小の幅を付け、`ops-ai-keys` が幅 1024 で園名、幅 1280 で「有効」が1行に収まることを測る。直す前の形で落ちることを確かめた | ルール化 HIRANO-825 |
| 2026-12-30 | HIRANO-825 | untested-branch | 直近に失敗があっても使えるキーは「使えます」と見せる決まりを文書に書いたのに、要確認へ変えても試験が全部通った（Opus のレビュー）。使えるまま支払いの失敗を記録した試験を足し、壊すと落ちることを確かめた | ルール化 HIRANO-717 |
| 2026-12-30 | HIRANO-825 | docs-claims-unverified-behavior | ADR の一覧が ADR-054 の実装の状態を本文と別に書き写していて、本文だけ直すと古いまま残った（thermos の2本）。一覧からは写しを消し、本文の「状態」だけを正本にした | ルール化待ち HIRANO-724 |
| 2026-12-30 | HIRANO-902 | router-default-scroll-reset | 生成を受け付けて URL に `runId` を足す移動に位置の指定がなく、ルーターの既定で画面が一番上へ戻った（スマホで「作っています」が見えなくなる。作成画面7つとも）。`?` 以降を変える移動は `usePageParams` に寄せ、`scroll: "keep"` か `"top"` を書かないと型で落ちる。`useSearchParams` の直接の利用は `tests/page-params.test.mjs` が止める（型で解決する検査への移しは HIRANO-922） | ルール化 HIRANO-902 |
| 2026-12-30 | HIRANO-902 | vacuous-test | 直した試験が、開き直しで画面を動かす・園の切り替えで位置を残す・状態の取り直しで表示を出す形に壊しても通り、「戻る」のシナリオは先に画面を上へ送っていて位置を保った状態を試していなかった（thermos と Opus のレビュー）。直した後の再レビューでも、作成画面7つの `reveal` の渡し方と画像の受付直後の文を壊して通り、幅 1280 の「戻る」はリンクを押す前に画面が上へ送られていた（Opus のレビュー）。`tests/generation-reveal.test.mjs` を足し、コードを17通りに壊した状態で、修正前に失敗・修正後に通過を確認。「戻る」は位置を動かさずにフォーカスして Enter で離れ、離れる直前の位置も確かめる | ルール化待ち HIRANO-767 |
| 2026-12-30 | HIRANO-902 | floating-rejection | シナリオが途中で落ちると、止めていた通信を流す処理と `page.unroute` が競り、「Route is already handled」だけを出して落ちた理由を隠した（直す前のコードで撮り直して気づいた）。`support/held-acceptance.mjs` は、流し終わるのを待ってから `unroute` する。直す前のコードで、位置が変わったという理由が出ることを確かめた | 文章のみ: 待つ順は手順ごとの判断が要る |
| 2026-12-30 | HIRANO-921 | activity-breaks-authorization | 認可の照合4か所が、利用者の操作で進む `session.updated_at` の一致を求め、権限が変わっていない読み取りと書き込みを断った（409、AI の受付は 403）。一致を外して無操作の期限だけを見る形にし、`session.updated_at` を読み取りと無操作の期限のほかに使うと落ちる検査を足した | ルール化 HIRANO-921 |
| 2026-12-30 | HIRANO-921 | guard-misses-equivalent-forms | 一致を求める書き方の検査が、止める形を並べて `NOT IN`・括弧・行の値・`BETWEEN`・`session.updatedAtMs` などを見逃した（thermos と Opus のレビュー）。`session.updated_at` と書いた所は許す2つの形のほかを止める作りに変え、見逃した形を悪例に足し、残る見ない形を docs/verification.md に書いた | 文章のみ: 許す形だけを通すか、止める形を並べるかは検査ごとに選ぶ。決まった列や関数の検査は、許す形だけを通す作りを先に試す |
| 2026-12-30 | HIRANO-921 | vacuous-test | 照合の版・Session の id・期限の一致を外しても、差し込みの試験が通った（thermos と Opus のレビュー）。停止と再開、退園と再参加、期限の作り直し、ほかの Session が残るログアウトを足し、条件を1つずつ外したコード（所属の操作で2か所にある条件は両方）で、修正前に失敗・修正後に通過を確認 | ルール化待ち HIRANO-767 |
| 2026-12-30 | HIRANO-927 | docs-claims-unverified-behavior | API の試験を4組にしたとき、組の数を写していた `docs/verification.md` の2行が「3つ」のまま残った（thermos と Opus のレビュー）。文書から数を消し、ジョブ名と組の総数は matrix から数える形にして、直書きすると落ちる試験にした | ルール化待ち HIRANO-724 |
| 2026-12-30 | HIRANO-838 | filtered-view-read-as-source | 結果の表示から空の「日時・場所・持ち物のまとめ」を外したのに、項目ごとのコピーと、競合後に残した編集の比較が、その絞った表示を読み取り元にしていた。空のまとめの「コピー」で編集欄が止まり、「出す前に確かめること」だけの編集は比較に出なかった（thermos と Opus のレビュー）。コピーは下書きの欄から読み、比較は空にした項目も「（空）」として全項目を出す形にし、2つとも画面の試験を足した | 一回限り |
| 2026-12-30 | HIRANO-838 | internal-note-in-handed-copy | 編集欄の「コピー」からは保育者向けの「出す前に確かめること」を除いたのに、園の共有の「すべてコピー」には残っていた（Opus のレビュー）。どの項目が保育者向けかを contracts の表1つに置き、2つのコピーが同じ関数で除く形にした。除くときのボタンは「すべて」と名乗らない | 一回限り |
| 2026-12-30 | HIRANO-838 | regenerate-keeps-stale-fields | 作成画面の再生成が、直していない項目まで前の下書きの値で埋め、日時を変えて作り直しても古い日時が残った。生成の前に1項目だけ書くと、残りの項目は空の下書きになった（Opus のレビュー）。AI の原文と比べて直した項目だけを引き継ぐ形にし、4つの定義で同じ試験を通した | 一回限り |
| 2026-12-30 | HIRANO-838 | vacuous-test | お便りの見本が入力にないことを書かないと確かめる試験が、部分一致で比べて「16日」の入力に「6日」を許し、気持ちと天気の言葉を見ていなかった。見本5つのうち4つに入力にない言葉が残っていた（Opus のレビュー）。取り出した語どうしを比べ、反例を足し、直す前の見本と判定で、修正前に失敗・修正後に通過を確認 | ルール化待ち HIRANO-767 |
| 2026-12-30 | HIRANO-920 | tree-equality-ignores-history | 親と中身が同じなら検査の結果も同じだとして main の CI を省いたが、phase0 の基点のコミットは squash で main の履歴から消えるので、main でだけ落ちる検査を省いていた（Opus のレビュー、写しの clone で再現）。その記録が変わったら全部を動かす直しも、積み重ねた PR で抜けた（thermos のレビュー）。基点が origin/main の履歴にあることを phase0 の検査で求め、PR の時点で落ちるようにした | ルール化 HIRANO-920 |
| 2026-12-30 | HIRANO-920 | unparsed-time-passes | 終わった時刻が読めない実行を、古さの比較が NaN で偽になるため新しいとみなした（Opus のレビュー）。24時間以内だと確かめられたときだけ使う比較に変え、時刻のない実行の試験を足した。再実行で延びない作成時刻で数える（thermos のレビュー） | 記録 |
| 2026-12-30 | HIRANO-920 | helper-job-blocks-verdict | 使い回しを調べるジョブが落ちると、全部の試験が通っても CI result が失敗した（Opus のレビュー）。失敗を問わないように直した後も、実行全体は失敗になり、件数の下限の連鎖から外れた（thermos のレビュー）。各ステップの失敗をジョブの失敗にせず、全部のジョブを動かす形にし、試験を足した | 記録 |
| 2026-12-30 | HIRANO-920 | untested-branch | 使い回しが成立した CI result をコマンドの入口から通す試験がなく、main の記録を残す所とログを消しても通った（Opus のレビュー）。入口から通し、書いた記録とログを確かめる試験を足した | ルール化 HIRANO-717 |
| 2026-12-30 | HIRANO-920 | docs-contradicts-check | main で全部のジョブを回すという文と、判定を決めるファイルの列挙を、github-workflow・fuzz-release のスキルと docs/github.md で直し漏らした（Opus のレビュー）。4か所を実装に合わせ、判定のジョブが動かすスクリプトが docs/github.md と fuzz-release の検査に載っていることを試験にした。スキルの列挙は消し、検査の一覧を指す文にした | ルール化 HIRANO-920 |
| 2026-12-30 | HIRANO-908 | copy-assumes-context | 知らない App の id を読み飛ばすようにしたら、その App だけが月の額で止まった園のホームに、作れる画像を「止めています」「作れません」と出した（Opus と thermos のレビュー） | ルール化待ち HIRANO-826 |
| 2026-12-30 | #560 | lifecycle-gap-in-contract | チャットの仕様に「残りの回数」「返事に使っていない範囲の境目」「検索せずに答えた理由」を画面に出すと書いたのに、契約にそれを返す操作も項目も無く、受付のあと始まらない Run を閉じる決まりも無かった（Opus の3人のレビュー）。やりとりの一覧を1組1件にし、`getChatAllowance` と項目を足し、時間内に始まらなければ失敗で閉じると書いた | 文章のみ: 文章で書いた画面の決まりに応答の項目が足りるかは、意味の対応を読む判断が要る。要件を足すときは、画面に出す文ごとに、契約のどの項目で分かるかをレビュー役に確かめさせる |
| 2026-12-30 | #560 | norm-text-copies | チャットの決まりの全文を core6・04 の説明・設計書に重ねて書き、検索の数え方と終わり方の言い方が場所で違った（Opus の保守性のレビュー）。正本を unlimited.md・03・06・ADR-052 に分け、ほかは参照にした | 文章のみ: 同じ意味の言い換えは文字の一致で見つからない。仕様の先頭に話題ごとの正本の表を置く形にそろえた |
| 2026-12-30 | #560 | docs-claims-unverified-behavior | 03 に「成功は上限の見積もりで記録する」が残り、応答の使用量で精算する Claude の実装（HIRANO-813）と食い違っていた。チャットの契約も、検索で「実際に開いたページ」を返すと書いたが、実装は結果に出た全ページを入れる（Opus のレビュー）。実装に合わせた | ルール化待ち HIRANO-724 |
| 2026-12-30 | HIRANO-918 | identity-set-after-write | 端末に利用者の印を書き終えてから、その利用者を画面が覚えていたので、書いている間に待ちの画面のログアウトが成立すると印が残った（thermos のレビュー）。最初の直し（先に覚えて、書けなかったら戻す）は、書いている間に別の確かめ直しに追い越されると前の利用者の下書きを残した（Opus の再レビュー）。ログアウトは書き終わるのを待ち、書けた利用者だけを覚える形にして、待つ間に画面を離れる順を含む4つの順を試験した | 記録 |
| 2026-12-30 | HIRANO-918 | leftover-callback-type | ログアウトのボタンの型が、直しで消した「後片付けを待たずに true を返す」渡し方を許したままだった（thermos の2本）。結果を待つ `MarkSignedOut` だけにした | 記録 |
| 2026-12-30 | HIRANO-918 | duplicated-ast-helpers | 新しい試験に、既にあるログアウトの試験と同じ補助（応答の組み立て、役割やボタンの探し方、待ち方）を写した（thermos の保守性のレビュー）。`tests/helpers/` の `sign-out-screen.mjs` と `min-dom.mjs` にまとめ、応答の組み立ては既にある `json` を使った | 文章のみ: 重複の検査は tests/helpers だけを見て、試験のファイルの中は見ない |
| 2026-12-30 | HIRANO-918 | vacuous-test | ログアウトの前に取った端末の印を渡さなくしても、試験が全部通った（Opus のレビュー）。応答を待つ間に別の人がログインし、その人の下書きと印が残ることを見る試験を足し、修正前に失敗・修正後に通過を確認（渡さない形に壊して2件とも落ちることを見た） | ルール化待ち HIRANO-767 |
| 2026-12-30 | HIRANO-919 | vacuous-test | 後片付けの重なりの性質の試験が、印と利用者の一致だけを見て、後片付けが丸ごと飛ばされて下書き・印・園の選択がすべて残っても通った（thermos と Opus のレビュー）。「後片付けした利用者が残らない」を足し、順を固定した試験も足した。飛ばすコードで、修正前に失敗・修正後に通過を確認 | ルール化待ち HIRANO-767 |
| 2026-12-30 | HIRANO-903 | conflated-state-kinds | 再生成してよいかを、下書きが ready で操作中でないことだけで決めていて、残した編集があるまま再生成すると編集が確認なしに消えた（製作レシピ・言葉変換・お便り・指導要録）。判定を replaceableTextEditor に寄せ、操作の印を symbol で隠した。直す前のように印を直接読む形は型検査で失敗する（tests/text-editor-unsaved-types.test.mjs）。ready と textEditorOperating を組み合わせて書く形は型では止まらず、画面の試験（tests/regenerate-kept-edit.test.mjs）で見る | ルール化 HIRANO-903 |
| 2026-12-30 | HIRANO-903 | vacuous-test | 再生成のある画面をすべて確かめるという試験が App の id の集合だけを比べ、要録の id を借りた見本があるため、指導要録の画面を外しても通った（thermos のレビュー）。見本を除いた並びをそのまま比べる形に直し、指導要録を一覧から外すと落ち、戻すと通ることを見た（修正前に失敗・修正後に通過を確認） | ルール化待ち HIRANO-767 |
| 2026-12-30 | HIRANO-903 | untested-branch | 再生成してよい下書きの判定から、対象の一致と操作中の条件を外しても、足した画面の試験が通った（thermos と Opus のレビュー）。保存を待つ間に移動させない条件も、メール・劇・要録で外して通った。判定の関数を直接呼ぶ試験と、保存を待つ間の移動の試験を足し、条件を1つずつ外すと落ちることを確かめた | ルール化 HIRANO-717 |
| 2026-12-30 | HIRANO-903 | docs-claims-unverified-behavior | 残した編集の印を読む関数を足したのに、2つの関数だけが読むと書いた検証の文書を直し漏らした（Opus のレビュー）。文書の3か所と見本のコードを、いまの関数に合わせた | ルール化待ち HIRANO-724 |
| 2026-12-31 | HIRANO-839 | prompt-rules-collide | 電話の台本の依頼文で、避けたいことと伝える事実がぶつかるときに台本へ事実を書くのか抜くのかが2つの決まりで食い違い、「伝える事実を漏らさず」が、相手の子のクラスや性別まで話すように読めた（Opus の3人のレビュー）。事実は台本に書いて言い方だけをやわらげる、ほかの子どもがだれか分かることは書かない、と優先の順を1つに決め、ぶつかる見本を1つ足した | 一回限り |
| 2026-12-31 | HIRANO-839 | vacuous-test | 電話の台本の見本の試験が、手当ての事実を消しても、責任を認める言い方や受診のすすめを足しても通り、ひとことが決まりの文の数を超えていても気づかなかった（Opus のレビュー、写しで7通り試した）。見本ごとに台本へ必ず出る語の表と文の数を持ち、反例を足して、手当てを消すなど壊した見本と、最後の問いが合わない直す前の見本で、修正前に失敗・修正後に通過を確認 | ルール化待ち HIRANO-767 |
| 2026-12-31 | HIRANO-839 | enumerated-id-copies | 作成画面を並べた試験5本に、App の id の一覧との照合がなく、App を足し忘れても通る形だった（thermos の保守性のレビュー）。5本に契約の `TEXT_FEATURE_IDS` との照合を足した。並べたシナリオの足し忘れは見ない | ルール化 HIRANO-839 |
| 2026-12-31 | HIRANO-839 | docs-claims-unverified-behavior | 生成を始めたときに表示が約290px 下へずれるという文の対象に、測っていない電話対応を足した（thermos の保守性のレビュー）。電話対応を外した | ルール化待ち HIRANO-724 |
| 2026-12-31 | HIRANO-935 | guard-misses-equivalent-forms | 廃止した進め方の文を止める検査が決まった語を含む行しか見ず、67本のスキルが最初に読む runtime.md に同じ意味の1行が残っていても通った（thermos 2本と Opus のレビュー）。言い回しを足し、直す前の runtime.md で落ちることを確かめた | ルール化 HIRANO-935 |
| 2026-12-31 | HIRANO-935 | procedure-contradicts-ledger | 依頼の共通手順に、直したミスは毎回検査にすると書き、初回は記録だけでよいとするこの台帳と、範囲外のルールは提案にとどめる mistake-to-rule に反した（thermos 2本と Opus のレビュー）。バグ修正の検査とレビュー指摘の扱いを分けた | 記録 |
| 2026-12-31 | HIRANO-868 | failed-step-blocks-rest | 期限が来た Run をまとめて終わらせる処理が、残高の合わない1件で毎回まるごと戻り、読めない10件で上限を使い切り、ほかの園の Run が一生終わらなかった（Opus のレビュー、再現済み）。書く前に1件ずつ確かめて飛ばし、飛ばした Run の ID と理由を出す形にした。直したあとの再レビューでも、別の Run の Attempt を指す dispatch、受領記録だけがある予約、読めない識別子の3つで同じ止まり方が残っていて、試験を足して直した | 文章のみ: どの失敗なら飛ばして先へ進めてよいかは処理ごとの判断で、機械で判定できない。verify スキルに確かめ方を書いた |
| 2026-12-31 | HIRANO-868 | broad-catch-hides-defect | 壊れた記録を飛ばすための catch が、すべての例外を「読めない」に数え、コードの誤りも記録の破損に見せていた（thermos と Opus のレビュー）。破損を表す例外だけを飛ばし、残りは投げる | 記録 |
| 2026-12-31 | HIRANO-868 | untested-branch | まとめ書きの guard の「入力の期限」と「実行待ち」の条件を外しても試験が通った（Opus のレビュー、再現済み）。選んだ直後に取り消し・claim・期限の延長・二重起動が割り込む試験を足した | ルール化 HIRANO-717 |
| 2026-12-31 | HIRANO-868 | concurrent-owner-race | 取り消し済みの Run の返却を期限切れの処理にも足し、同じ起動で並んで動く ai_dispatch と同じ行を取り合う形にした（回数の試験で気づいた）。返却は ai_dispatch だけに戻した | 記録 |
| 2026-12-31 | HIRANO-938 | inert-setting | Node の版を止める `engine-strict=true` を、pnpm 11 が読まない `.npmrc` に書いていて、Node 22 でも警告だけで `pnpm install` と `pnpm lint` が通った（poteto-mode の見直しの棚卸し）。設定を `pnpm-workspace.yaml` へ移し、合わない版で失敗することと `.npmrc` を置かないことの試験を足し、移す前に落ちることを確かめた | ルール化 HIRANO-938 |
| 2026-12-31 | HIRANO-938 | docs-claims-unverified-behavior | Node の版が違えば `pnpm` のスクリプトは止まると書いたが、依存を入れたあとに `apps/*`・`packages/*` の中で直接動かすと止まらなかった（thermos 2本と Opus のレビュー、Node 22 の実物）。止まる場合と止まらない場合を書き分けた | ルール化待ち HIRANO-724 |
| 2026-12-31 | HIRANO-938 | duplicated-ast-helpers | `.npmrc` を探す試験に、`scripts/repository-files.mjs` にある `git ls-files` の処理を書き直し、消したファイルも「ある」と数えた（thermos の保守性のレビュー）。`repositoryFiles` を使う形にした | 文章のみ: 重複の検査は tests/helpers だけを見て、試験のファイルの中は見ない |
| 2026-12-31 | HIRANO-928 | closed-enum-list-parse | 園の一覧の応答に、画面が知らない App の id（HIRANO-908）、事業者・月の額の段階・役割・項目（HIRANO-908 のレビュー）が1つでもあると、園の一覧全体を壊れた応答として捨てていた。知らない分だけを読み飛ばす。園の一覧の並び・入れ物・選択肢の値を形からたどり、どこに知らない値を足しても園が残ることを確かめる試験にした。同じ試験を直す前のコードに当てると落ちる。ほかの応答の読み取りは見ない | ルール化 HIRANO-928 |
| 2026-12-31 | HIRANO-840 | prompt-rules-collide | ヒヤリハット報告の依頼文で、「けがあり」のときは概要にけががあったと書く決まりと、書かれたことが食い違うときは決めない決まりがぶつかり、急ぐことが起きても「けがはありませんでした」とだけ書かせていた（Opus のレビュー3人）。食い違いの決まりを優先し、急ぐことが起きたら体調がまだ確かめられていないことも書くと決めた | 文章のみ: 2つの決まりがぶつかるかは文の意味の判断が要り機械化できない。ぶつかる組ごとに見本を置き、どちらを優先したかを見本の試験で固定する |
| 2026-12-31 | HIRANO-840 | vacuous-test | drive の共有からのコピーの確認が、前のコピーと同じ文を期待していて、共有のコピーが何も書かなくても通った。見本の試験は、経緯の順番の入れ替えと、その場でしたことの手立てへの書き写しを見ていなかった（Opus のレビュー）。コピーの前に目印の文字を書いて読み比べ、見本は順番と書き写しも見る。共有のコピーの書き込みを消すと、直す前のシナリオは通り、直した後は落ちることを確かめ、修正前に失敗・修正後に通過を確認した | ルール化待ち HIRANO-767 |
| 2026-12-31 | HIRANO-840 | unmeasured-layout-state | App を1つ足すと、AI結果の絞り込みの列が幅 1000 で 31px はみ出し、マウスで最後の App へ送れなかった（CI の drive が検出）。2行になる App の名前は、前から下が切れていた。幅 801px 以上でカードを 48px まで縮め、`runs-feature-carousel` が、はみ出しに加えて名前の下が切れていないことも測る。直す前の形で落ちることを確かめた | ルール化 HIRANO-840 |
| 2026-12-31 | HIRANO-840 | review-fix-drops-condition | 指摘を直すときに、急ぐ行を書かない例外から「今は変わりがない」の条件を落とし、受診のあとに具合が悪くなった場合まで急がない扱いにした（Opus の再レビュー）。医師や看護師にみてもらい、変わりがないと書かれているときだけに戻し、受診のあとに吐いた見本と、冷やして様子を見ただけの見本を足した | 記録 |
| 2026-12-31 | HIRANO-841 | hazard-not-covered | 遊び提案の依頼文に、猛暑や雷、川や池のそば、口をふさぐ大きさの線、見失い、首にかかるひもの決まりがなく、危ない条件を書いても普通の遊びの案になりうる文だった（Opus のレビュー、AI の実際の出力では未確認）。国や消費者庁の公表資料を元に決まりを足し、天気・水辺・場所の移動・具合の悪い子だけのときの見本を5件足した | 一回限り |
| 2026-12-31 | HIRANO-841 | prompt-rules-collide | 指摘を直して足した決まりが広すぎ、シャボン玉、さくのある屋上園庭、2人で手を引き合う遊びまで止めていた。昨日の大雨でも室内に移す文だった（Opus の再レビュー）。止める範囲を「今の天気」「さくのない屋上」「大人が引き上げる」に絞り、シャボン玉と池のある公園の見本を足した | 文章のみ: 2つの決まりがぶつかるかは文の意味の判断が要り機械化できない。ぶつかる組ごとに見本を置き、どちらを優先したかを見本の試験で固定する |
| 2026-12-31 | HIRANO-841 | vacuous-test | 遊び提案の見本の試験が、組の人数を合わなくしても、水の深さやうつぶせの注意を消しても通った（Opus の再レビュー、見本を8通り壊して確認）。見本ごとに要る注意の表と、組の人数の計算を足し、修正前に失敗・修正後に通過を確認（8通りに壊した見本を止められるかを見て、直す前の試験は止められず、直した後は全部止めた） | ルール化待ち HIRANO-767 |
| 2026-12-31 | HIRANO-923 | docs-claims-unverified-behavior | 受付で編集の欄が消える画面に、欄のない劇の生成まで含めて書き、前に書いてあったお便りを測らずに消した（thermos 2本のレビュー）。劇は再生成だけと書き分け、お便りをシナリオに足して測った | ルール化待ち HIRANO-724 |
| 2026-12-31 | HIRANO-923 | untested-branch | 余地を上のセーフエリアの分だけ短くしたのに、元の高さへ戻してもシナリオが通る形だった（Opus の再レビュー）。セーフエリアのある幅で、生成中に一番下まで送っても表示が隠れないことを足し、戻すと落ちることを確かめた | ルール化 HIRANO-717 |
| 2026-12-31 | #567 | rule-message-misdirects | 受け入れ条件に合わせて own-time-window の失敗文言へ `runAndArm` を戻したところ、非公開でシナリオから import できない関数へ案内する形が一部戻った（Claude Projects のレビュー）。指定の一文は残し、直後に watchEachFrame が中で呼びシナリオからは直接呼ばないと補った | 文章のみ: 案内どおりに直せるかは、案内の形を実際に書いてみないと分からない |
| 2026-12-31 | HIRANO-911 | browser-truncates-input | イラストの「内容」「画風」に `maxLength` を付け、超えた分をブラウザが黙って切り、上限の文が出なかった。HIRANO-870 で直したぬりえのテーマと同じ誤りで、試験はイラストを例外にしていた。例外をなくし、作成画面の入力欄に `maxLength` があれば落ちる試験にした | ルール化 HIRANO-911 |
| 2026-12-31 | HIRANO-911 | same-list-collected-twice | 続く2つの判定が、同じ画面の同じ欄の一覧を別々に集めていた（thermos の保守性のレビュー） | 一回限り |
| 2026-12-31 | HIRANO-917 | edit-without-field | 11の作成画面の誤りの状態は「編集した」とだけ知らされ、どの欄かを受け取らないので、ほかの欄を変えただけで誤りの文と `aria-invalid` が消えた。edit に欄の名前を必須にして、渡し忘れを型で止め、`tests/compose-check-focus.test.mjs` が全画面のほかの欄を1つずつ変えて文が残ることを見る | ルール化 HIRANO-917 |
| 2026-12-31 | HIRANO-917 | check-order-differs-from-screen | 劇とお便りの検査の順が画面の並びと違い、劇は空の欄、お便りは長すぎる任意の欄を、下のものから先に伝えた。`tests/compose-check-focus.test.mjs` が、必須の欄と上限のある欄を全部誤った値にして、伝える順が画面の並びと同じことを見る | ルール化 HIRANO-917 |
| 2026-12-31 | HIRANO-917 | untyped-test-input | 編集の知らせに欄の名前を必須にしたのに、`.mjs` の試験6ファイルの9か所が名前のない形を送り続け、1件が落ちた（thermos の2本と Opus のレビュー、CI）。型検査は試験に届かない。9か所すべてに実在する欄の名前を渡した | 一回限り |
| 2026-12-31 | HIRANO-917 | duplicated-ast-helpers | 編集の処理を4画面に同じ形で書いた（Opus のレビュー、CI の `tests/duplicate-helpers.test.mjs`）。`composeInputEditor` にまとめ、ぬりえとメールの手書きの段の移り変わりも共通の `reduceTextInputCheck` に寄せた | ルール化 HIRANO-729 |
| 2026-12-31 | HIRANO-917 | unconstrained-option-type | 劇の編集の処理が、欄の名前と変える値を別々に受け取り、食い違っても型が通った（thermos の保守性のレビュー）。劇は下書きのキーを欄の名前にそろえ、1つの名前で両方を決める。ほかの画面は今も別々に渡すので、取り違えて別の欄の誤りが消えたり残ったりする形を `tests/compose-check-focus.test.mjs` が止める | ルール化 HIRANO-917 |
| 2026-12-31 | HIRANO-917 | same-list-collected-twice | シナリオに足した欄の一覧の取得が、前からある必須の欄の一覧と重なった（thermos の保守性のレビュー）。欄の選び方を1か所にした | 文章のみ: 同じ一覧を集めているかは選択子の意味で決まり、静的に照合できない。verify スキルの runtime.md に書いた |
| 2026-12-31 | HIRANO-637 | untested-branch | サポート閲覧許可の SQL の条件のうち、運営者の停止、許可した人の再入園、Run と共有の持ち主や園の変更、一覧と取消の割り込みなど12か所は、外しても試験が通った（条件を1つずつ外す確認で発見）。それぞれを単独で破る試験を足し、外すと落ちることを確かめた | 文章のみ: SQL の中の条件は JavaScript の分岐として数えられず、変更した分岐の検査は届かない。条件を1つずつ外して試験が落ちるかを確かめる |
| 2026-12-31 | HIRANO-637 | idempotent-replay-revives | 取り消したあとに同じキーで許可を送り直すと、終わった許可を「作れた」と返していた（レビュー役の指摘）。409 `SUPPORT_GRANT_ENDED` にし、取り消し後の再送の試験を足した | 記録 |
| 2026-12-31 | HIRANO-637 | withdrawal-skips-dependents | 規約の同意を撤回しても、その人が出したサポート閲覧の許可が残り、同意し直すと再び見える状態に戻った（レビュー役の指摘）。撤回と同じ batch で許可も終わらせ、戻らないことを試験にした | 記録 |
| 2026-12-31 | HIRANO-637 | vacuous-test | 開いた内容を期限で閉じる試験が、最初から期限の時刻で始まり、30秒ごとの確認を消しても通った（Opus の再レビュー）。期限の前の確認では閉じず、過ぎた確認で閉じる形に直した。確認を消した状態で修正前は通過、直した試験では失敗し、戻すと通過を確認（修正前に失敗・修正後に通過を確認） | ルール化待ち HIRANO-767 |
| 2026-12-31 | HIRANO-637 | withdrawal-skips-dependents | 規約の撤回が確定してから Session を消すまでの間に届いた許可が、撤回のあとも残る形だった（Opus の再レビュー）。許可の条件にいまの版の同意を足し、撤回を割り込ませる試験を足した | 文章のみ: ある撤回で何を終わらせるかは業務の判断が要り、機械で見つけられない。撤回を書込みの直前に割り込ませる試験で確かめる |
| 2026-12-31 | HIRANO-637 | restore-revives-removed | 事故前の写しにいない運営者が、復元で運営者に戻る形だった（レビュー役の指摘）。再適用の規則に運営者の解除を足した | 記録 |
| 2026-12-31 | HIRANO-637 | failed-step-blocks-rest | 運営の許可の一覧が、読めない1行で全体を開けなくしていた（レビュー役の指摘）。その行だけを外して件数を伝え、壊れた1行を混ぜた試験を足した | 文章のみ: どの失敗なら飛ばして先へ進めてよいかは処理ごとの判断で、機械で判定できない。verify スキルに確かめ方を書いた |
| 2026-12-31 | HIRANO-939 | closed-enum-list-parse | 園の AI の設定と利用状況の応答に同じ読み方が残り、画面が知らない事業者か月の額の段階が1つあると、応答全体を壊れたものとして捨てていた（HIRANO-928 のレビュー）。知らない事業者は読み飛ばし、知らない段階は伝えずに額だけを出す。知らない事業者をどの位置に足しても知っている事業者が残ることと、知らない段階でも額が出ることを試験にし、直す前のコードで落ちることを確かめた。この2つの応答の状態・失敗の種類・増えた項目と、ほかの応答の読み取りは見ない | ルール化 HIRANO-939 |
| 2026-12-31 | HIRANO-925 | dead-end-state | 受付の確かめ直しが断られたときだけ解除を出し、サーバーの失敗（503）や送信の切断が続くと、書いた内容を失う再読み込みしか道がなかった（Opus のレビュー）。一度でも確かめて分からなければ、理由によらず解除を選べるようにし、確かめる前から残っていることと失われる条件を出す。409・400・503・切断・通信の失敗・再同意待ちのどれでも、解除して次の生成へ引き継げることを全画面の試験にした。通信の失敗の種類の一覧（型の元の `TEXT_CLIENT_ERROR_CODES`）を使い、確かめ直しがどの種類で終わっても、権限の失敗で閉じるか次に押すボタンを伝えることを `tests/text-compose-recovery.test.mjs` が照合する（種類が増えて次の操作がなければ落ちる）。見るのは共通の作成画面の確かめ直しだけで、ほかの画面の行き止まりは見ない | ルール化 HIRANO-925 |
| 2026-12-31 | HIRANO-925 | vacuous-test | 確かめる前から「受付不明を解除」を出しても、断られた理由の文を消しても、試験が全件通った（thermos の保守性のレビュー）。確かめる前は解除が出ないことと、理由ごとの文を試験にした。常に解除を出す形では77件、理由の文を消した形では1件が失敗し、戻すと通ることを確認（修正前に失敗・修正後に通過を確認） | ルール化待ち HIRANO-767 |
| 2026-12-31 | HIRANO-943 | permission-inferred-from-data | 利用状況の画面を開けるかを、月の額の段階が届いているかで決めていたため、画面が知らない段階が来ると、開ける副管理者にも入口を出さなかった（HIRANO-939 のレビュー）。園を管理する役割の判定（`managesGarden`）で決める形にし、役割ごとの試験に副管理者を足した。修正前に失敗・修正後に通過を確認 | 記録 |
| 2026-12-31 | HIRANO-843 | dead-end-state | 絵本ソムリエと劇脚本の画面だけが古い受付の扱いのままで、受付の確かめ直しが 503 や 409 に終わると、解除のボタンが出ず先へ進めなかった（thermos の保守性と Opus のレビュー）。ほかの App と同じ扱いにし、HIRANO-925 と同じ6通りの終わり方を両方の画面の試験にした。下書きが欄の並びでない App を足して、この試験の一覧に載せないと落ちる。mail と youroku の専用の画面は見ない | ルール化 HIRANO-843 |
| 2026-12-31 | HIRANO-843 | unanchored-pattern | 本の照合が「ページの題に書名が含まれる」だけで、「ぐりとぐらのかいすいよく」のページを「ぐりとぐら」の証拠にし、何冊も並ぶまとめのページも通した（thermos のバグと Opus のレビュー）。題を記号で区切った一片との一致にした後も、`：`・`〜`・かっこで続く続編や別の巻を通した（Opus の再レビュー）。書名の後に続く言葉をすべて調べる形にし、続編・別の巻・まとめのページの悪例と、書店や図書館の題の良例を試験に置き、決まりを1つずつ外すと落ちることを確かめた | 文章のみ: 何を境界とみなすかは対象の文法ごとに違い、静的な検査にできない。悪例と良例を試験に置く |
| 2026-12-31 | HIRANO-843 | normalized-match-shows-raw | 書名の照合はかっこの中を捨てて行うのに、確かめていないかっこの中を画面に出していた（Opus のレビュー）。照合する関数が、ページの題と合った書き方の書名を返す形にした | 文章のみ: 照合に使った文字と表示する文字が同じかは値の流れの意味で決まる。照合する関数が表示する値を返す形にそろえる |
| 2026-12-31 | HIRANO-843 | untested-branch | 共有した本の1冊ごとのコピーに確かめたページの URL が入らず、品質改善の写し・運営の閲覧・元の結果の取得も、検索結果の一覧を外す処理を消しても試験が通った（thermos の2人のレビュー）。それぞれに試験を足した。書き出しは、読めない結果が1件あると全体が失敗した | 文章のみ: SQL の中の条件は JavaScript の分岐として数えられず、変更した分岐の検査は届かない。条件を1つずつ外して試験が落ちるかを確かめる |
| 2026-12-31 | HIRANO-843 | vacuous-test | 画面の試験のサーバーが、絵本ソムリエの結果を保存の形（出典つき）でなく下書きのまま返し、読み取りが失敗しても元の文字を流す処理に助けられて通っていた。元の文字を流すのをやめ、サーバーを本物と同じ形にした。サーバーを直す前は16件が失敗し、直すと通ることを確認（修正前に失敗・修正後に通過を確認） | ルール化待ち HIRANO-767 |
| 2026-12-31 | HIRANO-843 | copy-assumes-context | 作成画面に「入力した条件は保存されません」と書いたが、入力は実行と一緒に保存し、AI結果で本人に見せている（Opus のレビュー）。劇脚本の同じ文も直した。止める額が検索1回分より低い園に「来月また作れます」と書いた文も、数え直す日だけを伝える文にした | ルール化待ち HIRANO-826 |
| 2027-01-01 | HIRANO-965 | heading-without-level | drive の ai-compose-return がページの見出しを名前だけで探していたため、絵本ソムリエの画面で、あとから出る同じ名前の h2 も見つけてたまに落ちた（PR 582・584 の CI）。level を書き添えて h1 に絞り、一覧や引数の `heading` で探すときに level がない書き方を `tests/drive-scenario-guards.test.mjs` で止めた。直す前のシナリオで検査が失敗し、直した後に通ることを確認。文字列の直書きと、`heading` 以外の名前の変数は見ない | ルール化 HIRANO-965 |
| 2027-01-01 | HIRANO-962 | unmeasured-layout-state | AI結果の絞り込みの列は、App が増えるたびに詰めて収めていたので、次の1つでまたあふれた（App 15個で幅801は126px、固定した後も62px はみ出し、名前が7つ切れた）。段の数を App の数と幅から決める形にし、`runs-feature-carousel` が App を15個に増やして測る。直す前の形で11件落ち、直した後に通ることを確かめた | ルール化 HIRANO-962 |
| 2027-01-01 | #582 | unmeasured-layout-state | カードの最小の幅は名前が4文字ずつ2行に収まる前提だったが、改行の規則が厳しいブラウザでは「ヒヤリハット報告」が3行になり下が切れる（Opus のレビュー、幅1280・App 15個で切れた）。名前に `line-break: normal` を付け、`runs-feature-carousel` がページ全体を `strict` にして測る。その1行を消すと落ちることを確かめた | ルール化 HIRANO-962 |
| 2027-01-01 | #582 | vacuous-test | シナリオの「App を15個以上並べた」の判定は、15個になるまで足すループの直後にあり、必ず真だった。段を常に1つにしても、固定した列の測定は通った（Opus の2本のレビュー）。判定を消し、カードの重なりと、固定した列の高さの割合を測る形にした。段を常に1つにした形で失敗し、直した後に通ることを確かめた（修正前に失敗・修正後に通過を確認） | ルール化待ち HIRANO-767 |
| 2027-01-01 | HIRANO-735 | vacuous-test | ソースの文字列を見る検査を、画面を描く試験に置き換えたとき、ぬりえとイラストの「生成できないあいだの文」を別の文にしても、利用可否を見ずにボタンを押せるようにしても、試験が全件通った（thermos と Opus のレビュー）。生成できない状態・受付待ち・離脱確認・個人情報の手がかりを両画面で確かめる試験を足した。画面を12通りに壊した写しで、足した試験がどれか落ち、壊さないコードで通る（修正前に失敗・修正後に通過を確認） | ルール化待ち HIRANO-767 |
| 2027-01-01 | HIRANO-965 | heading-without-level | drive の ai-compose-return がページの見出しを名前だけで探していたため、絵本ソムリエの画面で、あとから出る同じ名前の h2 も見つけてたまに落ちた（PR 582・584 の CI）。level を書き添えて h1 に絞り、一覧や引数の `heading` で探すときに level がない書き方を `tests/drive-scenario-guards.test.mjs` で止めた。直す前のシナリオで検査が失敗し、直した後に通ることを確認。文字列の直書きと、`heading` 以外の名前の変数は見ない | ルール化 HIRANO-965 |
| 2027-01-01 | HIRANO-962 | unmeasured-layout-state | AI結果の絞り込みの列は、App が増えるたびに詰めて収めていたので、次の1つでまたあふれた（App 15個で幅801は126px、固定した後も62px はみ出し、名前が7つ切れた）。段の数を App の数と幅から決める形にし、`runs-feature-carousel` が App を15個に増やして測る。直す前の形で11件落ち、直した後に通ることを確かめた | ルール化 HIRANO-962 |
| 2027-01-01 | #582 | unmeasured-layout-state | カードの最小の幅は名前が4文字ずつ2行に収まる前提だったが、改行の規則が厳しいブラウザでは「ヒヤリハット報告」が3行になり下が切れる（Opus のレビュー、幅1280・App 15個で切れた）。名前に `line-break: normal` を付け、`runs-feature-carousel` がページ全体を `strict` にして測る。その1行を消すと落ちることを確かめた | ルール化 HIRANO-962 |
| 2027-01-01 | #582 | vacuous-test | シナリオの「App を15個以上並べた」の判定は、15個になるまで足すループの直後にあり、必ず真だった。段を常に1つにしても、固定した列の測定は通った（Opus の2本のレビュー）。判定を消し、カードの重なりと、固定した列の高さの割合を測る形にした。段を常に1つにした形で失敗し、直した後に通ることを確かめた（修正前に失敗・修正後に通過を確認） | ルール化待ち HIRANO-767 |
| 2027-01-01 | #583 | vacuous-test | 相談の内容を消す試験が園の設定の許可だけを使い、消す対象の種類を1つに絞っても通った（thermos と Opus のレビュー）。AI結果と共有の許可も混ぜた（種類を絞った形で、修正前に失敗・修正後に通過を確認） | ルール化待ち HIRANO-767 |
| 2027-01-01 | #583 | vacuous-test | 定時処理の名前の期待値を実装の一覧から作ったため、処理を定時処理から外しても試験が通った（Opus のレビュー）。名前を試験の側に手で書く形に戻した（処理を1つ外した形で、修正前に失敗・修正後に通過を確認） | ルール化待ち HIRANO-767 |
| 2027-01-01 | #583 | generated-pragma-kept | drizzle-kit が書いた `PRAGMA foreign_keys` を、D1 では使わない決まりなのに migration 0044 に残した（thermos のレビュー）。D1 は無視して子の表を連鎖で消すので、守られていると読み違える | ルール化 #583 |
| 2027-01-01 | HIRANO-842 | guard-misses-equivalent-forms | 発達特性サポートの結果から診断名・薬・受診の言葉を見つける検査が、「モーターチック」「言葉の遅れ」「お薬で」「医師に相談」「AD-HD」や、見えない空白を挟んだ形を通した。背景の断定も行の終わりだけを見ていた（レビュー役の実行）。直したあとも「発達が少し遅れている」「薬を与える」、かぎかっこで囲んだ断定が通り、2回目のレビューで見つかった。別の書き方178件を試験の表にし、正規表現の枝を1つずつ消すと必ず落ちることを確かめ、文ごとに終わりを見る形にした | ルール化 HIRANO-842 |
| 2027-01-01 | HIRANO-842 | overbroad-pattern | 同じ検査が「各自閉める」を「自閉」、「健康診断」を「診断」と読み、ふつうの下書きを失敗にした（レビュー役の実行）。直したあとも「対処方法」を「処方」、「園児相互」を「児相」と読んだ（2回目のレビュー）。3回目のレビューでは、誤飲の記録「飲んだ薬の数」まで落としていた。ふだんの文102件が通ることを、前後の文字を変えて試験で確かめる | ルール化 HIRANO-842 |
| 2027-01-01 | HIRANO-842 | mandatory-text-skips-state | どの結果にも出すと決めた相談先の案内が、下書きを読めないときの画面と、JSON の書き出しに出なかった。正常に読めた状態だけで確かめていた（レビュー役の実行）。画面は 503 の試験、書き出しは2形式の試験で止める | ルール化 HIRANO-842 |
| 2027-01-01 | HIRANO-842 | copy-assumes-context | 失敗の文が、通信の失敗でも入力の診断名のせいに読め、断られたあとの案内は、まだ押せない生成ボタンを押すように書いていた（レビュー役） | ルール化待ち HIRANO-826 |
| 2027-01-01 | #587 | guard-misses-equivalent-forms | 立場の値の寄せ間違いの検査が、union の一部の形だけが持つ値（`state.kind === "error"` の後の `state.reason`）を絞られた後の型で見て、先に比べた立場の値が消えると素通りした（thermos 2本と Opus のレビュー）。持ち主の形ごとに宣言した型を集め、`const` と分割代入で受けた値・型引数・`!(…)`・片側だけ別の条件つきの並びも見るようにして、悪例を試験に足した | ルール化 HIRANO-806 |
| 2027-01-01 | #587 | vacuous-test | 並びを表と switch へ移したとき、値を違う組に書いても落ちない試験が残った（利用状況と2段階認証のログイン切れ、保持期間の取得など。thermos の品質担当と Opus のレビュー）。理由ごとの結果を並べた試験を足した。直した後の再レビューで、共有の詳細・園の確認・ログインの二重送信にも同じ穴が見つかり、試験を足した（表の値の入れ替えや `disabled` の削除など13か所の壊した形で、修正前に失敗・修正後に通過を確認） | ルール化待ち HIRANO-767 |
| 2027-01-01 | #589 | copy-change-missed-references | ぬりえにも「入力に戻る」を出したのに、全 App の確かめ直しの試験の「ぬりえにはない」という分岐、規約の試験が渡す古い引数、検証手順書の「ぬりえには「入力に戻る」がない」が残った。画像の試験だけを回して push し、CI の root の試験2件が落ちた（Opus と thermos のレビュー、CI） | ルール化待ち HIRANO-971 |
| 2027-01-01 | #589 | copy-assumes-context | 生成を受け付けたか分からないときの説明が、画面にない「状態」の確認を求め、履歴へ移ると入力が消えるのに「入力内容は保持しています」と書いていた（Opus のレビュー）。イラストの前からの文も同じで、両方の画面を、履歴で確かめることと入力が消えることを伝える文に直し、試験で固定した | ルール化待ち HIRANO-826 |
| 2027-01-01 | #591 | copy-assumes-context | 開けない実行の説明が、確認を終えたあとや生成できないときも「このまま入力内容の確認へ進んでください」と言い、所属していない園の実行も「履歴で探せます」と書いていた（Opus と thermos のレビュー）。理由を3つに分け、進み方はどの段階でも当てはまる文にして生成できるときだけ出し、画面の試験で全文を固定した | ルール化待ち HIRANO-826 |
| 2027-01-01 | #591 | vacuous-test | 開けない実行の試験が、どの理由にも共通の文だけを見ていて、理由を取り違えても通った。リンクの検査は、文に「履歴」があるときだけ働いた（thermos の品質担当と Opus のレビュー）。理由ごとの全文と、操作の有無を必ず比べる形にした（理由を入れ替えた形で、修正前に失敗・修正後に通過を確認） | ルール化待ち HIRANO-767 |
| 2027-01-01 | HIRANO-941 | duplicated-ast-helpers | 劇脚本の全体のコピーだけ、見出しつきの文を専用の関数で組み立てていたため、共有の画面からのコピーには見出しが付かなかった（HIRANO-840 のレビュー）。専用の関数を消して、どの App も `textHandOverText` を通す。作成画面と共有のコピーが同じ文かを全部の App で照合する試験を足した（`tests/shared-artifacts.test.mjs`、直す前のコードで失敗を確認） | ルール化 HIRANO-941 |
| 2027-01-01 | HIRANO-941 | cleanup-skipped | 劇の drive シナリオに足した共有を解除せずに終え、同じ園を使う後のシナリオの共有の一覧に残る形だった（thermos の2本と Opus のレビュー）。共有の確認を1回にまとめ、詳細から解除して終える | 文章のみ: どのシナリオが園を共有するかと、何を残してよいかは手順ごとの判断が要り、静的に判定できない |
| 2027-01-01 | HIRANO-941 | duplicated-ast-helpers | 共有からのコピーを確かめる手順を、文章の App の共通の流れから劇のシナリオへ写した（thermos の保守性のレビュー）。`support/draft-copies.mjs` に1つにした（手順の一部だけの写しなので、HIRANO-729 の検査では見つからない） | ルール化 HIRANO-729 |
| 2027-01-01 | HIRANO-975 | dead-end-state | 受付の確かめ直しが断られたときの次の操作を画面ごとに書いていたため、共通のフォーム（HIRANO-925）、劇と絵本（HIRANO-843）、画像（HIRANO-967・HIRANO-970）を直しても、メール返信と指導要録の行き止まり（HIRANO-946）が残っていた。文と操作を1つの表にまとめ、契約の App の一覧から作った全 App の試験で、断られ方ごとに次の操作があることを確かめる。直す前のコードではメール返信と指導要録で、HIRANO-967 の前のコードでは画像で落ちた。画面が表の外で受付不明の操作を決めると `recovery-outside-table` が落ちる | ルール化 HIRANO-975 |
| 2027-01-01 | HIRANO-975 | refresh-on-refusal | メール返信は、実行結果か元の結果の取得が403のときもログインの確かめ直しを呼び、画面が作り直されてまた403を受け、確かめ直しを止まらずに繰り返していた（全 App の試験で見つけた。試験の中では3秒で約200回）。ログイン切れのときだけ確かめ直し、断られた取得が1回で終わることを全 App の試験で確かめる。下書きの取得が403のときは、共通の下書きの欄がまだ確かめ直しを繰り返す（今の API では送信元の誤りでしか起きない） | 記録 |
| 2027-01-01 | HIRANO-975 | forbidden-erases-input | 指導要録の実行結果の取得が403のときに入力を消すようにしたが、API は一時的な失敗も403で返すため（HIRANO-972）、1回の失敗で書いた内容が全部消えた。画像だけに書いていた「一時的な失敗も403」の例外を指導要録にも書き、403では残して閉じることを全 App の試験で確かめる | 記録 |
| 2027-01-01 | HIRANO-975 | dead-end-state | 実行結果を見られずに閉じた画面には、次に押すものがなかった。試験は URL を直接開いて入力へ戻っていたため、気づけなかった。閉じ方ごとの文とボタンを表に置き、全 App の試験は画面のボタンを押して戻る | ルール化 HIRANO-975 |
| 2027-01-01 | HIRANO-975 | vacuous-test | 全 App の試験で、画像だけ「通信の失敗」を理由なしに省いていた。文章の App の終わり方の一覧と画像の一覧が同じであることを確かめ、起きない終わり方は、起きないことを試験にした。修正前に失敗・修正後に通過を確認（一覧から「通信の失敗」を抜くと1件失敗、戻すと通過） | ルール化待ち HIRANO-767 |
| 2027-01-01 | HIRANO-975 | guard-misses-equivalent-forms | recovery-outside-table が、自作の部品・関数・変数・改名・`hidden` を通した形と、受付不明の自動の解除を見逃していた。置いた部品の中身と、確かめ直し・解除の使い先を、別のファイルまで型でたどるようにし、形ごとに見本を足した | ルール化 HIRANO-806 |
| 2027-01-01 | HIRANO-975 | refocus-after-use | 閉じた画面から「入力に戻る」を一度押すと、その後の生成が終わるたびと、受付不明を解除したときに、フォーカスが最初の欄へ飛んだ。戻った印を一度で使い切る形にし、全 App の試験で、戻ったあとに解除と生成まで進めてフォーカスを確かめる。修正前に失敗（文章の11 App の403と404）・修正後に通過を確認 | 記録 |
| 2027-01-01 | HIRANO-975 | kept-input-unguarded | 指導要録で「入力した内容は保持しています」と出した画面で園を切り替えると、確認なしに入力が消えた。この画面でも離脱の確認を出し、生成を重ねる前に履歴を見る案内も足した。全 App の試験が、入力を残すと決めた App で園を切り替えて確かめる | 記録 |
| 2027-01-01 | HIRANO-975 | dead-end-state | メールの元の結果が別の園のものだと、閉じた画面の「新しく入力する」を押すたびに同じ結果を読み、また閉じた。断られた元の結果は読み直さない形にし、押したあとに生成までできる試験を足した。修正前に失敗・修正後に通過を確認 | ルール化 HIRANO-975 |
| 2027-01-01 | HIRANO-846 | mutates-before-load | drive の auth-session-lifecycle が、設定画面や2つ目のタブの読み込みの応答を待たずに Session を期限切れにしていた（HIRANO-834 のレビュー）。期限切れの後に API へ届いた要求が Session の行を消し、画面の get-session が 401 でなく 200 になる。読み込み8種類のどれを止めても同じ落ち方になった。残っている応答が全部返ってから変える `watchApi` を作り、`expireSessions`・`expireTermsConsent` の直接の呼び出しを検査で止める | ルール化 HIRANO-846 |
| 2027-01-01 | #594 | vacuous-test | 要求を止める部品の試験が、止める処理を登録したかだけを見て、実際に断るかを見ていなかった。要求を通す形に壊しても全部通った（thermos の品質担当と Opus のレビュー）。偽の画面から登録した処理を動かして、断ったか・中継したかを見る形にした。修正前に失敗・修正後に通過を確認（変える間も要求を通す形に壊すと失敗し、戻すと通る） | ルール化待ち HIRANO-767 |
| 2027-01-02 | HIRANO-947 | resend-after-unknown | 受付不明の確かめ直しが外部AIの許可なしの403で断られたとき、受付済みの再送にも返る403を未受付の証拠と読み、新しい生成を開いた。断る理由ごとの再送の返り方を契約の表 `FORM_RUN_REPLAY` に1つ持ち、再送にも返る理由は画面の回復の表に行がないと型で落ち、表と実際の API の答えを試験で照合する | ルール化 HIRANO-947 |
| 2027-01-02 | HIRANO-982 | unmeasured-layout-state | ホームの今週のカードは文字100%でしか測っておらず、320px・文字150%以上で見出しが飾りの円に溶け（コントラスト 1.29:1）、曜日の文字が重なった（Opus のレビュー）。円を文字の拡大に追わない大きさにして見出しの右を空け、曜日を折り返す。`home-overview` が文字200%でも測り、直す前の形で 1.29:1 として落ちることを確かめた | ルール化 HIRANO-982 |
| 2027-01-02 | HIRANO-982 | lower-bound-as-exact | 履歴の続きが残る日の件数を、合計だけ「以上」と出し、きょうと曜日は言い切った（Opus のレビュー2件）。件数の型を `exact`・`atLeast`・`unknown` に分け、件数だけを取り出して文にする場所をなくした | 記録 |
| 2027-01-02 | HIRANO-982 | surrogate-split | 名前の1文字目を `slice(0, 1)` で取り、「𠮷」の丸が化けた（Opus のレビュー）。前からあった上部の帯の丸も同じだった。`userInitial` にまとめて両方で使う | 記録 |
| 2027-01-02 | HIRANO-982 | override-loses-to-load-order | 共通の CSS の幅の狭い規則が、後から読む部品の CSS の同じ詳細度の規則に負け、余白が変わらなかった（Opus のレビュー、計測）。部品の中の余白は部品の CSS に置く | 記録 |
| 2027-01-02 | HIRANO-982 | untested-branch | シナリオの待ち先を `role=status` からクラス名へ替え、役割を外しても落ちなくなった（Opus のレビュー、役割を外して確認）。役割も待ち先に入れ、描画の試験でも箱の役割を固定した | ルール化 HIRANO-717 |

## 集計できていない範囲

2026-11-27 の台帳作成時点で、上の2件は Linear のイシュー本文で出典を確かめた。2026-11-18 より前の PR の Thermos 指摘は、一覧として集計していない。過去の指摘が再び出たときは、その時点で `記録` から書き始める。
