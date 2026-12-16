# ファジングの運用

ファジングの起点、失敗の定義、反例の記録と起票、止める条件を定める運用の正本。段階3の柱 A（[factory.md](factory.md#a-リリースごとのファジングと修正pr)）の設計を、実行できる手順にしたもので、factory.md と食い違うときはこの文書を優先する。追跡は Linear の親イシュー HIRANO-542 とその子イシュー。

状態（2026-12-16 JST）: API の外部境界のファザー（`pnpm fuzz:api`、HIRANO-544）と、プロパティテストの増量（`FUZZ_RUNS`、HIRANO-545、手順は [property-testing.md](property-testing.md#節目の増量実行)）と、UI ランダムウォーク（`explore/ui-random-walk`、HIRANO-546）がある。反例から修正 PR までの順番は `fuzz-release` スキル（[SKILL.md](../../.agents/skills/fuzz-release/SKILL.md)、HIRANO-547）で、下の「起票」の判定と「止める条件」は `node scripts/fuzz-release.mjs triage`・`weaken` が行う。

## API のファザーの実行

```bash
pnpm fuzz:api --runs 1000 --seed 42          # 本文読み取り（reader）と HTTP（http）を両方回す
pnpm fuzz:api --only http --runs 300 --seed 42 --path 90:1:1   # 反例を再生する（出力の replay をそのまま使う）
pnpm fuzz:api --target http://127.0.0.1:8787  # 起動済みのローカル API へ送る（http だけ、未ログイン）
```

- 既定は、本番と同じ `createApp` をローカル Miniflare の D1・R2 に載せ、ログイン済みの owner と園を1つ用意してから送る。ルートは `createApp` の登録から作る。
- `--target` は `localhost`・`127.0.0.1`・`[::1]` だけを受け付け、それ以外は1件も送らずに終了コード 2 で止まる。接続できないときや、失敗を判定する前に止まったときも終了コード 2 で止まる。`--target` では本文読み取り（reader）は回さず、HTTP を未ログインのまま送り、`content-length` を書き換えず、秘密値の照合はスタックと SQL だけになる。
- `--seed` を省くと fast-check が選んだ seed を表示する。失敗したら fingerprint・seed・path・最小化した入力（秘密値は伏せ字）・再生用のコマンドを表示し、終了コード 1 を返す。
- HTTP の run は1つの D1 を順に使うので、前の run が作った状態に依存する反例は、`--path` だけの再生（新しい D1）では出ないことがある。そのときは同じ `--runs` と `--seed` で `--path` なしに回す。縮小まで同じ結果になる。
- 起票済みの失敗は `apps/api/tests/api-fuzz-known.json` に、fingerprint・detail（出力の `detail`）・イシュー ID で1行ずつ書く。両方が完全に一致した失敗だけを「既知」と表示し、終了コードに数えない。直したイシューの PR でその行を消す。本文読み取りの既知の行が smoke で出なくなると、試験が行の削除を求める。
- `pnpm verify` には固定 seed・少回数の smoke（`apps/api/tests/api-fuzz.test.mjs`）だけが入る。

## UI ランダムウォークの実行

```bash
node scripts/verify-app.mjs launch --synthetic
node scripts/verify-app.mjs run explore/ui-random-walk --seed 42 --steps 30 --role admin
node scripts/verify-app.mjs cleanup
```

| シナリオ | 役割 | 確かめること |
|---|---|---|
| `explore/ui-random-walk` | owner・admin・member（`--role`、既定は owner） | 自分の園の利用者でログインし、画面に見えている同じオリジンのリンクを seed つきの乱数で1つ選んで押すことを `--steps` 回（既定30）くり返す。各歩で `5xx`・`uncaught`・`console-error`・`off-map`・`no-alert` を記録する |

- `launch --synthetic` の run だけで回る。シナリオが園の owner と、`--role` が owner でなければその役割の職員を作る。ボタンは押さず、AI の生成・送信・書き出しは行わない。
- 候補のリンクは行き先と名前で重複を除き、並べ替えてから選ぶ。今いる画面へのリンク（設定画面の「設定」など）も候補に入れる。リンクのない画面ではホームを開き直す。候補は見えているリンクだけなので、同じ経路になるのは seed・役割・歩数・画面サイズ（`--viewport`）が同じときに限る。
- `off-map` は `docs/harness/feature-map.json` の画面のパス（`/*` を除く）のどれにも当たらない URL に着いたときで、fingerprint の画面 ID はリンクを持っていた元の画面とする。`no-alert` は、class が `-error`・`--error`・`__error` で終わる表示中の要素が `role=alert` の中にも外側にもないとき。`console-error` から、ブラウザが 4xx 応答に出す「Failed to load resource: … status of 4xx」は除く（4xx は失敗に数えない）。ほかの問題は、起きた時点の URL の画面 ID で記録する。
- コンソールエラーと 5xx は `pnpm drive` 本体も数えるので、`summary.md` の「コンソールエラーと5xx応答」とランダムウォークの表の両方に出る。
- `--seed` を省くと時刻から作る。証跡の `summary.md` の「ランダムウォーク」に seed・画面サイズ・再実行のコマンド・画面 ID の列・歩ごとの表（fingerprint つき）が出て、問題のあった歩はスクリーンショットを残す。1つでも問題があれば終了コード 1。
- 1歩ごとに、通信が終わって 500ms 新しい要求がなく、`aria-busy` もない状態（Playwright の `networkidle` と同じ 500ms）を最大10秒待つ。SPA のリンクでは `networkidle` が待たないため、シナリオが要求を数える。超えたとき、押す前にリンクが入れ替わったとき、押しても URL が10秒変わらないときは、その歩で止めて失敗にする（表はそこまでの歩だけになる）。
- `scenarios/explore/` のシナリオは suite と CI の `pnpm drive:ci` に入らない。

## 起点

- 起動するのは人だけとする。人がクラウドセッションに依頼したときに1回実行する。定期実行やタグの push での自動起動はしない。factory.md の流れ1のうち、現時点では人の手動起動だけを採る。
- 実行の対象のコミットは [release.md](../release.md#ファジングの起点) の「ファジングの起点」に従う。
- 実行環境は、クラウドセッションの中のローカル Miniflare（API と D1）と、`pnpm drive` の合成モード（`launch --synthetic`）だけとする。デプロイ済みの環境（Cloudflare の development を含む）と実 Provider には送らない。
- API のファザーも合成モードと同じ設定で起動する。合成 Provider を使い、開発者の `apps/api/.dev.vars*` を読まず、`AUTH_SECRET` はその実行のために一時生成した値を使う。
- 有料のファジング・録画・証跡保存のサービスは使わない（[factory.md](factory.md#いまの前提2026-11-15-jst) の予算）。

## 対象

| 対象 | 接頭辞 | 方法 |
|---|---|---|
| API の外部境界 | `api` | fast-check で不正な JSON・巨大値・境界値・ヘッダの組合せを作り、ローカルの Miniflare のルーターへ送る |
| プロパティテストの増量 | `prop` | 既存のプロパティテスト（[property-testing.md](property-testing.md)）の実行回数を、ファジングの実行時だけ増やす（通常の `pnpm test` では増やさない） |
| UI ランダムウォーク | `ui` | 画面に見えているリンク（ナビを含む）をたどり、着いた画面を機能マップ（[feature-map.md](feature-map.md)）で照合する `pnpm drive` のシナリオ |

## 失敗の定義

次の表のどれかが起きたら失敗とする。トークンは fingerprint と起票の本文で使う名前で、この表にないトークンは使わない。「いまの検出」は、ファザーがない現時点で既存の仕組みが拾えるかを示す。

| トークン | 失敗 | いまの検出 |
|---|---|---|
| `5xx` | API が 5xx を返す | `pnpm drive` が UI の操作中の 5xx 応答を記録する。API 境界は `pnpm fuzz:api` |
| `uncaught` | 未捕捉の例外が出る（Worker のログ、Node の `uncaughtException`・`unhandledRejection`、ブラウザの `pageerror`）。本文読み取り関数が決めたエラー以外を投げる | `pnpm fuzz:api`（`waitUntil` の reject と、本文読み取り関数の例外）。ブラウザの `pageerror` は UI ランダムウォーク |
| `secret-leak` | 応答・画面・ログに秘密値（Token、Cookie の値、API キー、パスワード）やスタックトレース・SQL が出る | `pnpm fuzz:api`（秘密値は応答の本文と Set-Cookie 以外のヘッダ、スタックと SQL は本文。SQL は利用者の入力を返す 2xx での誤検出を避けるためエラー応答だけ） |
| `error-shape` | 4xx・5xx の本文が契約（`04-api-contract.yaml` の `Error`：UPPER_SNAKE の `code`、`message`、任意の `request_id` だけ）と違う | `pnpm fuzz:api` |
| `console-error` | ブラウザのコンソールにエラーが出る | `pnpm drive` が記録する。失敗として数えるのは UI ランダムウォーク |
| `off-map` | 機能マップにない画面へ着く | UI ランダムウォーク |
| `no-alert` | 失敗を表す表示に `role=alert` がない | UI ランダムウォーク |
| `invariant` | プロパティテストの不変条件が破れる | 既存のプロパティテストが検出する。本文読み取り関数が期待と違う値・エラーを返すときも `pnpm fuzz:api` が使う |

4xx は、入力の誤りを正しく断った結果なので失敗に数えない。ただし応答に秘密値やスタックが含まれれば `secret-leak`、本文の形が契約と違えば `error-shape` とする。

## 反例の記録

反例ごとに、次の4つを記録する。

| 項目 | 内容 |
|---|---|
| seed | fast-check の `seed`（UI は乱数の seed） |
| 反例のパス | fast-check の `path`。`fc.assert` に `{ seed, path }` を渡すと縮小後の反例を再生できる。UI はたどった画面 ID の列 |
| 最小化した入力 | 縮小した後の入力。秘密値は伏せ字にする |
| fingerprint | 下の規則で作った文字列 |

記録する前に、同じ seed と path で再実行して同じ反例が出ることを確かめる。証跡（ログ、スクリーンショット、`summary.md`）は `.artifacts/` に置き、Git に入れない。

### fingerprint の規則

fingerprint は `<対象>;<失敗のトークン>;<正規化した入力形>` とする。同じ不具合から出た反例が同じ fingerprint になり、値が違うだけで別の起票にならないようにするためである。

- 対象: 接頭辞のあとに空白を1つ置いて対象を書く。`api` はメソッドとルート（`api POST /api/auth/sign-up/email`）か本文読み取りの関数名（`api readBoundedBody`）、`prop` はテストファイルの名前（`prop tests/ai-run-property.test.mjs`）、`ui` は失敗した画面の画面 ID とする。
- ルートの引数は `{引数名}` に置き換える。例 `/organizations/abc123/invitations` は `/organizations/{organizationId}/invitations`。
- 失敗のトークン: 上の表の名前だけを使う。
- 正規化した入力形: 値を次の区分に置き換え、オブジェクトのキーは辞書順に並べる。例 `body{email:string(long),password:string(empty)}`。本文がオブジェクトでないときは `body(missing)`・`body(invalid-json)`・`body(array(n))` のように括弧で囲む。ルートの引数は本文の前に空白1つで `params{organizationId:string(short)}` と書く。`prop` と `ui` で入力の形がないときは `-` とする。

| 型 | 区分 |
|---|---|
| 文字列 | `string(empty)`、`string(short)`（1〜64文字）、`string(long)`（65文字以上）、`string(control)`（制御文字を含む） |
| 数値 | `number(negative)`、`number(zero)`、`number(positive)`、`number(nonfinite)`（NaN・Infinity）、`number(fraction)` |
| その他 | `boolean`、`null`、`missing`（キーがない）、`array(empty)`、`array(n)`（要素が1つ以上）、`invalid-utf8`（本文が UTF-8 として読めない）、`invalid-json` |

区切りの `;` は入力形の中に現れない（区分の名前に `;` を使わない）。

## 起票

1. fingerprint で Linear（チーム hirano、プロジェクト minori_v2）を、アーカイブ済みと Done・Canceled・Duplicate を含む全状態から検索し、ページを最後まで取得する。取得に失敗したら起票せずに止める。キーワード検索はあいまい一致なので、候補の本文の fingerprint が完全一致するものだけを同じ反例とする。
2. 未完了の同じ反例のイシューがあれば、新しく起票せず、そのイシューに今回の起点・seed・日時をコメントする。
3. 一致するのが Duplicate だけなら、その重複先のイシューで手順2〜4を判定する。Canceled だけなら新しく起票し、Canceled のイシューと関連付ける。
4. 一致するのが Done のイシューを含み、未完了のものがなければ、再発として新しく起票し、同じ fingerprint の Done のイシューすべてと関連付ける。本文に「再発 n 回目」と書く。n は同じ fingerprint の Done のイシューの総数とする。
5. どれもなければ、反例1つにつき1件起票する。
6. 起票は [linear.md](../linear.md) の手順に従い、親を HIRANO-542 にして、作成後に ID と本文を読み戻す。

起票の本文は次の形にする。

```markdown
## 目的

ファジングで見つかった反例 `<fingerprint>` を、再現テスト付きで直す。

## 範囲

<反例が通る API のルート・画面・関数。分からなければ「調査から」>

## 反例

- fingerprint: `<fingerprint>`
- 起点: `<gate-* タグ>`（または「起点なし」と main のコミット）
- 失敗のトークン: `<失敗の定義の表のトークン>`
- seed: `<seed>`
- 反例のパス: `<path>`
- 再発: <なし、または「再発 n 回目（元: HIRANO-N、…）」>
- 関連要件ID / Test ID: <分かれば。なければ「なし」>
- 依存・親: HIRANO-542

## 最小化した入力

<縮小後の入力。秘密値は伏せ字>

## 観測

<状態コード、例外のメッセージ、画面の状態。証跡は .artifacts/ の場所だけを書く>

## 受け入れ条件

- [ ] 反例を最小の再現テストにし、修正前に失敗することを示した。
- [ ] 修正後に再現テストと `pnpm verify` が成功した。
- [ ] 既存のテストを弱めていない。
```

修正は、再現テストが失敗することを先に示してから行う（[tdd](../../.agents/skills/tdd/SKILL.md)）。修正 PR の本文は [検証成果物](../github.md#検証成果物) の形にする。修正 PR のマージは人が行う。所有者が任せた Claude のマージ（[release.md](../release.md#claude-がマージした変更を-revert-したとき)）を修正 PR に使うかどうかは人が決める。

## 止める条件

次のどれかが起きたら、その回の実行と起票を止め、人に判断を仰ぐ。

- 1回の実行で、新しく作るイシュー（再発を含む。手順2のコメントは数えない）が11件目に達する。ファジングの設定か生成器の誤りを疑い、11件目以降は起票しない。
- 再発の起票で n が2以上になる（同じ反例を2回直しても再発した）。その起票は行い、修正には進まない。
- 修正 PR が既存のテストを弱める（削除、skip、期待値の緩和、実行回数の削減）。その PR はマージしない。

1回の実行は、3つの対象で出た反例をまとめて数える。止めたあとの反例は、起票もコメントもしない。止めたときは、理由と起点・fingerprint を親の HIRANO-542 にコメントする。

## 人間が決めること

- `gate-*` タグの push を契機にした自動起動へ移るかどうかと、その時期。
- 段階3（[factory.md](factory.md#段階3を始める前提条件)）の前提が満たされたかどうかと、A を始める時期。
- 止める条件に当たったあと、実行を再開するかどうか。

## 初回試走の記録（2026-12-16 JST、HIRANO-548）

この節は、設定の妥当性を確かめた初回の記録だけを残す。2回目以降の実行の数値は、その回の Linear イシューに書き、この文書には規則や設定の変更だけを足す。

起点：なし（`gate-*` タグがまだないため、main の `163157f` をクラウドセッションのローカルで回した）。seed は3種とも `20261216` に固定した。

| 対象 | コマンド | 回数・範囲 | 所要時間 | 反例 |
|---|---|---|---|---|
| API | `pnpm fuzz:api --runs 1000 --seed 20261216` | reader 1,000 run と http 1,000 run | 約41秒（`typegen` と `tsc -b` を含む） | 新しい反例なし。既知の HIRANO-721（2件）と HIRANO-722（401・400 の2件）を「既知」と表示した |
| プロパティテストの増量 | `FUZZ_RUNS=100 FUZZ_SEED=20261216 node --test tests/ai-run-property.test.mjs tests/offline-draft-property.test.mjs` と、同じ環境変数で `node --test apps/api/tests/invitation-property.test.mjs`（2回に分けて実行） | AI実行・オフライン下書きの9テストと、招待の3テスト | AI実行・オフライン下書きは約1秒。招待は約50分（順次の操作列 約41分、同時実行 約10分） | なし |
| UI ランダムウォーク | `node scripts/verify-app.mjs run explore/ui-random-walk --seed 20261216 --steps 30 --role <役割>` | owner・admin・member を各30歩、画面サイズ 1280x800 | 1役割あたり33〜37秒（`launch --synthetic` の約27秒を除く） | なし（3役割とも問題のあった歩 0 / 30）。偽陽性1件（下記） |

UI で着いた画面は、owner と admin が home・nurie・mail・illust・seisaku・runs・settings・members・shared の9つ、member がそこから seisaku と members を除いた7つだった。owner と admin は見えるリンクが同じなので、同じ seed では30歩の経路が完全に同じになり、違う経路は実質2本だった。usage・youroku・geki・image-prep・run・shared-artifact などには届かなかった。

### 偽陽性

- owner の1回目は、1歩目（`/` から `/ai/nurie`）で「通信が 10 秒以内に終わらない」で止まった（約18秒）。同じ時刻に Vite が `motion/react` の依存を最適化し、ページを読み込み直していた（`launch --synthetic` のログの「optimized dependencies changed. reloading」）。原因はこの読み込み直しと見ている。`launch` 直後と同じ条件では再実行していない。
- 同じ再実行コマンド（admin・member を回したあと）では30歩とも問題なく、再現しなかった。「反例の記録」の規則に従い、反例として記録も起票もしていない。

### 起票

新しい反例がないので、起票もコメントもしていない。`node scripts/fuzz-release.mjs triage` は `findings` が空の JSON を入力の誤り（終了コード 2）として断るので、反例が0件の回は triage を回さない。

### 設定の見直し案

- UI: `launch` 直後の依存の最適化による読み込み直しを避ける。`apps/client/vite.config.ts` の `optimizeDeps.include` に `motion/react` を足すか、ランダムウォークの前に `motion/react` を使う画面を一度開く。
- UI: 役割ごとに seed を変える（例：owner は seed、admin は seed+1、member は seed+2）。同じ seed では owner と admin が同じ経路をたどる。
- UI: 30歩では9画面までだった。歩数を60に増やすか、seed を変えて複数回回すと範囲が広がる。画面サイズを変えると候補のリンクも変わるので、`--viewport 390x844` も候補にする。
- プロパティテストの増量: 招待だけが約50分かかる。招待は別の background で回し、所要時間の目安（[property-testing.md](property-testing.md#節目の増量実行) の約1時間）は今回の実測（約50分）を加えて更新する。今回の seed では HIRANO-679（`expire` が重なって Session が切れる）の反例は出なかった。679 を直すまでは seed によってその失敗が出る。679 の本文には fingerprint（`prop apps/api/tests/invitation-property.test.mjs;invariant;-`）がなく、完全一致の検索では見つからない。反例が「`expire` の連続のあとの `resend` が 401」なら 679 と同じとみなし、「起票」の手順2に従って 679 にコメントし、新しく起票しない。
- API: 1,000 run で約41秒と軽く、新しい反例は出なかった。次回は `--runs` を増やすか seed を変える。増やしたときの所要時間は未計測。
- 止める条件の上限（1回の実行で新しく作るイシュー10件）: 今回は0件で、上限が妥当かを判断する材料はまだない。
- 証跡: プロパティテストのログには、コマンドと環境変数が残らない。次回は API と同じようにログの先頭へコマンドを書き出す。
