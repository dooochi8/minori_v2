# 検証計画

minori_v2 でエージェントの変更を証明する手段の一覧。dev-base の `docs/harness.md` の段階1・2を、このリポジトリでどこまで導入したかを記録する。各行の状態は「未着手」「導入済み」「対象外（理由）」のいずれかにする。導入済みの行には、実行したコマンドと結果を根拠として残す。

記録日: 2026-11-22 JST（`main` の上に PR #256 を積んだ状態）。追跡: HIRANO-530。部品の構成と流れは [検証パイプライン](harness/README.md) を参照。

## 段階1：決定論的な検査

| 手段 | 状態 | 実行コマンド | 根拠 |
|---|---|---|---|
| harness-check | 導入済み | `pnpm check:harness` | 20 rules passed。生の API と大域の値を止める9ルール（`raw-effect`・`raw-timer`・`raw-random`・`raw-process-env`・`raw-clock`・`raw-inner-html`・`raw-web-storage`・`raw-fetch`・`raw-use-blocker`）は、型で参照先を確かめる下の banned-global に移した（HIRANO-737）。残るルールは、言い換えの抜け道一式（別名代入・分割代入・`?.`・`["x"]`・`(0, x)`・括弧・`Reflect.apply`・`.call`・`.bind` など。系統ごとに `tests/helpers/regex-rule-forms.mjs`）で落ちることを `tests/harness-check.test.mjs` が全ルールに求める。新しいルールを足すと、その一式を足すまで試験が落ちる（HIRANO-737）。呼び出しの系統（`test-weakening` など）は別名代入から `.bind` までの9種を必須にする。別の系統を名乗っても、悪例に出てくる関数の呼び出しだけで当たるルールは「呼び出し」の系統でなければ失敗し、「CSS の値」は CSS だけを見るルールにしか使えない。同じ試験は各悪例を文ごとと最初の括弧のあとで改行しても試す。1行ずつ照合するので、改行で分けると `test-weakening`・`vacuous-status-assertion`・`request-body-presence`・`duplicate-is-record`・`conversation-retention-raw-expiry`・`raw-css-color`・`raw-css-radius`・`raw-css-spacing` は見逃す。これらは `lineLimit` に移し先（HIRANO-798、AST の検査へ移す）を書いて固定し、見逃さなくなったら宣言を消すまで試験が落ちる。`duplicate-is-record` は `"scope": "repository"` で、Git に入る・入りうるコードのファイル（`.ts`・`.tsx`・`.mts`・`.cts`・`.js`・`.jsx`・`.mjs`・`.cjs`）すべてで `isRecord` の定義を止める。対象は `function`・`function*`・`const`・`let`・`var` の直後の `isRecord`、カンマ区切りの宣言（`let a = 1, isRecord = …`）、`as isRecord` の別名、`isRecord(…) {` のメソッド（`static` などを含む）、`isRecord:` に関数を置くプロパティ。許可は `packages/contracts/src/record.ts` と `.agents/`（スキル付属のスクリプト）だけで、apps・packages は `@minori/contracts` の `isRecord` を import し、build の前に動く `scripts/`・`tests/` の `.mjs` は `packages/contracts/src/record.ts` を相対パスで import する。名前で照合するので、同じ判定に別の名前を付けた関数は止めない。baseline に残る違反は code-comment の 51ファイル・312件と、vacuous-status-assertion の3ファイル・4件。code-comment は本文単位で固定している（HIRANO-524）。テストファイル（`tests/`、`apps/*/tests/`、`packages/*/tests/` の `*.test.mjs`）は `test-weakening` と `vacuous-status-assertion` が見る。前者は `.skip`・`.only`・`.todo` と `{ skip: … }` などの指定を止める（HIRANO-550）。後者は応答のステータスを否定（`!== 200`、`notEqual(…status, 200)`）や範囲（`>= 400`）だけで確かめる assert を止める（HIRANO-707）。`secret-literal` は `"scope": "repository"` で、トップレベルの `include` にかかわらず、Git に入る・入りうる全ファイル（`git ls-files --cached --others --exclude-standard`。まだ `git add` していない新しいファイルを含む。画像などと、`.gitignore` の対象の `.env`・`.dev.vars`、リンクは見ない）を見る。Git の作業ツリーの外では理由を出して失敗する。止める形は、`sk-` に続く20文字以上で数字と英大文字を含むもの（または32文字以上の英小文字と数字）、AWS のアクセスキー ID（`AKIA`・`ASIA`）、秘密鍵のヘッダ（PGP を含む）、数字を含む20文字以上の `Bearer` の直書き（大文字小文字を問わない）。`"redact": true` なので、出力・baseline・`--self-test` の失敗表示に値と行を出さず、場所と番号だけを出す。この形が1か所でもあるファイルは、ほかのルールの出力でも全行を伏せる（秘密鍵の本文の行も出さない）。悪例を置く `harness.config.json` は allow。Google・Resend などの鍵の形は対象外（HIRANO-552）。`raw-css-color`・`raw-css-radius`・`raw-css-shadow`・`css-token-definition` は `apps/client/app` の CSS を見る。`raw-css-color` は宣言の値にある生の色（16進、`rgb()`・`color()` などの色関数、`white`・`gray` などの主な色名。大文字小文字を問わない）、`raw-css-radius` は `var(--…)` 1つでない角丸（`0`・`0px`・`unset` は可）、`raw-css-shadow` は `var(--…)` の並びでない影（`none` は可）と `drop-shadow()` を止める。`raw-css-spacing` は余白（margin・padding・gap）と文字の大きさの生の長さを止める。見るのは余白の段階（`--space-*`）へ移した画面の CSS だけで、画面を移すたびに `include` へ足す（HIRANO-982）。`css-token-definition` は `--color-*`・`--radius-*`・`--shadow-*` などのトークンを tokens.css の外で定義するのを止める。どれも `apps/client/app/tokens.css` は allow。既存の違反は baseline（色7・角丸112・影1、ファイル単位の件数）に入れ、日だまりの各イシューで減らす。照合は1行ごとなので、値を複数行に分けた書き方は見ない。見出しの書体（`apps/client/app/fonts/`）は `node scripts/build-fonts.mjs` で作る（`pip install fonttools==4.69.1 brotli==1.2.1` と raw.githubusercontent.com への通信が要る）。画面のソースの文字列に新しい文字が入ると `tests/design-tokens.test.mjs` が落ちるので、そのときに作り直す（HIRANO-709） |
| drive の判定0回の step | 導入済み | `pnpm drive run`・`pnpm drive:ci`（`scripts/drive-checks.mjs`、試験は `tests/drive-checks.test.mjs`） | step の前（前の step と最後の操作の後）に判定（`expect`・`expectNoProblems`・成功した `waitFor`・`waitForURL`・`waitForFunction`）が1つもなければ、そのシナリオを step 名つきで失敗にする。条件分岐や0件の繰り返しで飛ばされた判定、操作より前に始めた待ち、別のページの Locator の待ちは数えない。判定の中身が空振りしないかは見ない（HIRANO-707） |
| 真偽値の useRef の目印 | 導入済み | `pnpm test:root`（`scripts/stale-intent-flag.mjs`、試験は `tests/stale-intent-flag.test.mjs`） | `apps/`・`packages/` の `.ts`・`.tsx` で、`useRef(true)`・`useRef(false)` の目印を初期値と逆のリテラルにする書き込み（`=`・`||=`・`&&=`・`??=`、添字 `["current"]`、`const alias = ref` の別名を含む）を見つけ、次のどれでもなければ失敗にする。変えた文の直後（間に置けるのは目印の書き込みだけ）が try/finally、書き込みが try か catch のブロックの中（入れ子の関数・getter などの中は除く）にあり、その finally で戻す。直後の文（式文・`void`・`await`・`return`）が `.finally(…)` の呼び出しで、そのコールバックで戻す（名前で照合し、Promise かどうかは見ない）。`useEffect`・`useLayoutEffect`・`useInsertionEffect` の本体の直下で変え、本体のすべての return が戻す cleanup を返し、最後の文がその return である。どの場合も、戻す文は `=` で初期値を書くもので、その前に置けるのは `=` による目印の書き込みだけ（ほかの呼び出しや条件付きの return が先にあれば失敗）。照合は宣言（symbol）単位。後で使う意図の目印（mail の `revealNoticeAfterRequest` 2件、home の `focusAfterRetry` 1件）は試験の許容に件数で固定し、増やさない。値がリテラルでない書き込み、ref を別の関数に渡して書く形、`Object.assign`・`Reflect.set`、useState の印は見ない（HIRANO-708） |
| 生の API と大域の値（型で参照先を解決） | 導入済み | `pnpm test:root`（`tests/banned-global.test.mjs`）と push 前の `pnpm check:banned-global` | [harness.banned-global.json](../harness.banned-global.json) の9ルールを、`packages/contracts`・`features`・`db`・`apps/client`・`apps/api` の tsconfig で作った TypeScript の型検査器で、1ファイルにつき1回の走査で調べる。識別子・プロパティ・`["x"]`（定数のキーを含む）・分割代入・JSX の属性と展開・オブジェクトの値・`Reflect.get`/`set`・`Object.assign`・`getOwnPropertyDescriptor` を `getSymbolAtLocation`（別名は `getAliasedSymbol`）と型のプロパティで解決し（`Reflect`・`Object` の関数は、呼び出しが解決した宣言で見分けるので、`globalThis.Reflect.get`・`Reflect["get"]`・`const { assign } = Object` も同じ扱い）、宣言が lib.dom.d.ts・lib.es5.d.ts・@types・workers の型・react・react-router にある禁止の宣言を指せば止める。照合は名前と持ち主（interface・namespace・module。`declare` で宣言し直したものも大域）の組で、設定した名前と持ち主はどれも悪例のどれかで当たり、全ルールに悪例と良例があることを試験が確かめる（当たらない名前や持ち主を書き足せない）。`targets` は `kind`（`symbol`・`written-key`・`attribute`・`module-specifier`・`zero-argument-date`）で形を分け、知らないキーは失敗にする。`symbol` はどこで触れても止め、引数に渡す・既定値にする・部品の属性に渡す・`typeof` の値も止める（`fetch`・`Date.now`・`Math.random`・`process.env`・`localStorage`・タイマー・`useEffect` 系・`useBlocker`/`usePrompt`・`insertAdjacentHTML`・`setHTMLUnsafe`・`document.write`）。`fetch` は以前、注入の位置（既定値・`??` の右など）だけ通す `inject` だったが、iOS アプリでは通信を Native HTTP Bridge へ回すため、注入の既定値も `apps/client/app/platform/api-fetch.ts` の `apiFetch` にし、`inject` と `use` のキーはなくした（HIRANO-769）。別名・`??=`・即時関数・getter・配列・`Map` を通しても、触れた時点で止まる。`written-key`（`innerHTML`・`outerHTML`・`srcdoc`・`dangerouslySetInnerHTML`・`srcDoc`）は、書き込む先の型に関係なく名前で見る。代入・論理代入・分割代入や `for-of` での書き込み、オブジェクトのキー、JSX の属性と展開、`Object.assign`・`defineProperty`・`defineProperties`・`Reflect.set`・`getOwnPropertyDescriptor` を止め、読むのと取り除く分割代入（`{ srcDoc, ...rest }`）は通す。要素そのものを写す `{ ...el }` も、中のキーを書いたとみなして止める。型を付け替えた変数に入れてあとから展開しても、入れた行で止まる。属性名の `srcdoc`（大文字小文字と定数を問わない）は、呼ぶ関数を問わず、引数でそのあとに値が続けば止める（`setAttribute`・`setAttributeNS` と、その `["x"]`・`.call`・`.apply`・`.bind`・`Reflect.apply`・配列の展開）。`createAttribute` は名前だけで止める。引数なしの `new Date()`・`new Date`・`Date()`・`super()`（Date の派生クラス）は、解決したシグネチャが DateConstructor のものかで判定し、空か長さ不明の展開・`Reflect.construct(Date, [])`・`Date.call`・`Date.bind`・`Reflect.apply` も止める（長さ1以上の組なら通す）。`Date` を callback（`map(Date)`）や引数なしの型（`new () => Date`。省略可能な引数を含む）に渡すのも止める。`process` が宣言されていない api・packages では、`process.env`・`globalThis["process"].env`・`Reflect.get(globalThis, "process").env`・`const { env } = process` を名前で止め、`node:process`・`process` の import（動的な import と require を含む）と `cloudflare:workers` の `env` も止める。タイマーは `timers/promises`・`node:timers/promises` も止める。allow（platform など）の中で生の値を変数やオブジェクトの値・短縮プロパティに入れて export し、別のファイルから使うと、使った側で止まる（import・再 export の行では止めない）。対象のファイルがどの tsconfig にも入っていなければ失敗する。見ないもの：型の消えた値（`as` で `Record<string, unknown>` などに広げた大域、`string` 型のキーでの添字）、大域の値や組み込みを自作の構造の型で受ける形（`const w: { localStorage: Storage } = window`・`const clock: { now(): number } = Date`。`Pick<Window, …>` なら止まる）、`Object.fromEntries` で組み立てたキー、変数に入れた組を展開して渡す属性名、配列以外（`Set` など）を回す `for-of` の代入の分割代入、`eval`・`Function` の文字列、関数の中で引数として受け取った request を呼ぶこと（大域の `fetch` ではない）、platform の関数が中で包んで返す値、省略可能なプロパティとして型を付け替えたオブジェクトの JSX 展開、`as [number]` のように型を偽った展開、`Intl.DateTimeFormat` など Date 以外の今の時刻、たどる別名は8段まで。リポジトリでの所要は約10秒（HIRANO-737） |
| 読めない入力を「ない」にする書き方（silent-none-fallback） | 導入済み | `pnpm check:harness`（`node scripts/silent-none-fallback.mjs`。台帳は `scripts/cli-inputs.json`、書き方の判定は `scripts/silent-fallback-rules.mjs`、台帳の形と照合は `scripts/cli-inputs-manifest.mjs`、引数の読み取りは `scripts/cli-arguments.mjs`、試験は `tests/silent-none-fallback.test.mjs` と `tests/cli-input-failures.test.mjs`） | **台帳**：`scripts/` の `.mjs` と `.py` のうち引数を読むもの（CLI）は、すべて `scripts/cli-inputs.json` に載せる。パスや証跡を取る引数は `inputs` に1件ずつ書き、`argv` の `{input}` に試験が「ないパス」と「読めない形の入力」を順に入れる。`tests/cli-input-failures.test.mjs` が台帳の試験ごとに CLI を起動し、終了コードが0以外で、共通の読み取りの「入力がない: <パス>（<label>）」「入力を読めない: <パス>（<label>）: 」を出すことを確かめる（終了コードだけでは依存の欠けやビルド前の失敗でも通るため）。試験を持つ入力の一覧は `tests/silent-none-fallback.test.mjs` に固定し、`inputs` を `none` に書き換えると落ちる。**引数の照合**：CLI と、CLI でない import 先が解析する `--名前` は、`inputs` か `flags`（パスでない理由）のどちらかに書かないと失敗する。集めるのは `node:util` の `parseArgs` の文字列の引数と、手書きの解析が比べる名前（`===`・`case`・`startsWith`・`includes`・`indexOf` など、配列・`Map`・`Set`・表の見出し、それらを入れた定数）。`new Set([…])` と表の見出しに置いた `--名前` は、子プロセスに渡すものでも数える。**共通の読み取り**：`scripts/cli-input.mjs` の `readInput`（found・missing・unreadable）・`requireInput`・`optionalInput`（ないは null、読めないは失敗）で読む。どれも同期で、`kind` は `bytes`・`text`・`json`（中身を読む。既定の上限 64 MiB、`maxBytes` で変える）と `file-stats`（通常のファイル）・`directory`・`path-stats`・`link-stats`（lstat）。JSON の構文エラーは行と列だけを出し、中身を載せない。FIFO は `text` で読めるが、書き手のない FIFO を読むと書き手が来るまで止まる。**失敗を空にする書き方**：`scripts/` の `.mjs`（`cli-input.mjs` と `exempt` の CLI を除く）で、次の4つを失敗にする。(1) 読み取りを包む `catch`（`.catch`、`.then` の第2引数を含む）に、失敗を知らせないまま空の値を返すか先へ進む経路が1つでもある。知らせたとみなすのは、投げる、0でない終了コードを立てる、エラーを関数か外の変数に渡す、空でない値を `push`・`unshift`・`add` で記録する、のどれか。出力（`console`・`*.stderr.write`・`log` など）だけでは知らせたとみなさず、同じファイルの関数に渡したときはその中の経路をたどる。`error.code` が `ENOENT`・`ENOTDIR` だけの分岐は通す。(2) 読み取りを包む `finally` から空の値の `return`・`break`・`continue` で抜ける（代入や後始末だけなら失敗は残るので通す）。(3) `existsSync` の結果だけで、空の値を返す・代入する・`continue` か `break` で抜ける・代入しないまま進む。(4) `readInput` の `value` を `??`・`||`・分割代入の既定値で補う（先に `status` を見ていても失敗にする。`requireInput` か `optionalInput` を使う）。通す例と落とす例は `tests/silent-none-fallback.test.mjs` の一覧が正本。**見ない範囲**：位置で渡すパス（`argv[2]` など）、正規表現・`find`・`some` で比べる引数と、`{ flag: "--x" }` のように値に置いた名前（どれも台帳に手で書く）。別の CLI から import した解析の引数（`sse-recovery.mjs` が使う `verify-app.mjs` の `parseArgs` など）。読んだ文字列を渡した先の関数が、解析の失敗を空の値にする書き方（`parse(readFileSync(file))` の `parse` の中）。別ファイルの関数経由の読み取り、import した関数や引数で受けた関数に渡したエラーが本当に知らされるか、`filter` に渡した `existsSync`、`Promise.allSettled`、子プロセスでの読み取り、shell の CLI、計算したキーの `fs[name]`。`pnpm check:harness` に付けた引数はこの検査に渡るので、引数を受けると終了コード 2 で止まり、`node scripts/harness-check.mjs --prune` などの直接の実行を示す（HIRANO-736） |
| 並べ替えの動きの再読み込み確認 | 導入済み | `pnpm test:root`（`tests/helpers/still-on-load-sites.mjs`・`tests/helpers/animated-selectors.mjs`、試験は `tests/still-on-load.test.mjs`）と `pnpm drive run`（`support/still-on-load.mjs` の `assertStillOnLoad`、試験は `tests/drive-still-on-load.test.mjs`） | `apps/client/app` の `.tsx` と `.css` から次の部品を見つけ、`data-still-on-load="<名前>"`（文字列そのまま）の印と、同じ名前で `assertStillOnLoad` を呼ぶ drive シナリオがなければ失敗にする。対象は2つ。1つ目は、`layout`・`layoutId` を持つ motion の部品（`motion/…`・`framer-motion/…` の `motion`・`m` とその別名・分割代入・`motion[tag]`・条件で選んだもの、名前空間 import、`motion/react-m`・`motion/react-client` の部品、`motion.create(…)`・`motion(…)` で作った部品、`layout` が既定で有効な `Reorder.Item`、展開した props の中を含む。中身を読めない展開した props も対象）。2つ目は、key 付きの一覧の行（`map`・`flatMap`・`Array.from`・別の関数・変数・`push`・配列・展開した `key`。行の部品を呼び出し側で key 付きにした場合と、その中身、`memo`・`forwardRef` で包んだ部品を含む）にある、motion の入り（`initial`・`animate`・`whileInView`・`variants`）、当たる CSS の有限の `animation`（`:is()`・`:where()` を展開し、子の結合子・タグ・クラス・属性の有無で照合。`:not(…)` と兄弟の結合子の条件は無視して広めに当てる。部品の外の祖先は、対象をタグかクラスで絞った規則に限って呼び出し側にあるとみなす）、インラインの `style` の animation。変数は、その場所から見える const だけを読む。部品の戻り値（`if`・`switch`・`try` の中を含む）や JSX の子に付けた作り直しの key、`infinite` だけの動き、`:hover`・`:active`・`:focus*` の規則、文書の上に描く画面のつなぎの疑似要素（`::view-transition-*`）の規則は対象にしない。変数に入れてから使う要素、`useMemo` の中、描画を渡す関数の中の key は、作り直しのためでも行とみなして止める。`layout` が条件なしで有効（`true`・文字列・その const・両方の枝が有効な三項・`x \|\| true` など）なら別に失敗にする（HIRANO-711）。同じ印の名前を別の部品に付けた場合と、CSS のネスト（読めない）も失敗にする。並べ替えのない決まった順の行の入り（利用枠の輪、生成した結果の項目、下書きの欄）は試験の除外に理由つきで固定し、当たらない除外も失敗にする。見ない形は、変数に入れた className の組み立て（const の文字列と、className の中の `cx({ row: … })` のような object の鍵は読む）、ほかのファイルから import した className・motion の部品、定義と違う名前で受けた既定 export の行の部品、`let` の値、属性の値による絞り込み（有無だけ見る）、展開した object で渡す `style`、`@starting-style` と transition の入り、`element.animate()`。シナリオは名前で照合するので、同じ部品を使う別の画面（共有の一覧の `arriving-row`）は1本の確認で足り、呼ばれない関数の中の呼び出しも数える。`assertStillOnLoad` は文書の始まりから毎フレーム、印の要素の transform の変化（0.01px を超えるもの）と、中身を含む有限の animation・transform 系の transition を数え、`loaded` の後 300ms と 3 フレームまで1フレームも動かないことを確かめる。新しい文書を開かない `load`、reduced-motion のままの呼び出し、印の見える要素が1つも現れない場合、見張りの間に画面の幅が変わった場合（motion は幅の変化の後 250ms 並べ替えの動きを止めるので、動きがなくても通ってしまう）も失敗にする。印のない子の JS による transform は見ない（HIRANO-787） |
| API の拒否を status だけで扱う分岐 | 導入済み | `pnpm test:root`（`scripts/status-only-error-mapping.mjs`、試験は `tests/status-only-error-mapping.test.mjs`） | `apps/client/app` の `.ts`・`.tsx`（試験を除く）で、403・409・429 を本文の code を見ずに画面の扱いに対応づける形を失敗にする。API はこの3つを複数の code で返すため（同意の門の後ろに登録した `/api/v1` の 403 は `CONSENT_REQUIRED`、受付の 403 は `AI_FEATURE_SUSPENDED`・`EXTERNAL_AI_CONSENT_REQUIRED` など）。status は `.status`・`["status"]`・`status` という名前・`const`／`let` の初期値の別名・分割代入の改名（引数を含む）・`Number(…)`、数値はリテラルか `const` の定数で見る。判断として見るのは、`===`・`==`（左右どちらでも、論理和でつないでもよい）の真の側、`!==`・`!=`・`!(…)` の偽の側（`?:` の偽、`if` の else、then が return か throw で抜ける `if` の後ろの文）、配列・`new Set` の `includes`・`has`、`switch` の `case`（中身のない case から流れ込む先を含む）。表は、status を鍵にした表（`{ 403: … }`・`new Map([[403, …]])`。値が code を鍵にした表なら通す）、配列の中の `{ status: 403 }` で `code` がないか null の行、`find`・`filter`・`some`・`every` などで status 同士だけを比べる引き方（#432 の修正前の形）を見る。次のどれかなら通す。判断の側で code を比較・添字・`switch` に使うか、名前に code・state・rejection を含む関数に渡す（code は `code`・`…Code` という名前の値、`.code`・`.state`、名前に rejection を含む関数の呼び出し）。判断の側の値そのものが code を読む式である。その status に結び付いた code（`status === 403 ? await readRejectionCode(…) : null` の値か、条件で同じ status も見ている code）の条件の `?:`・`if` の else 側か、同じ関数の前の `if` の条件にそれがある。`&&` の左で code を比べている。結び付かない code の判定、読んだだけ・オブジェクトに入れただけ・ほかの関数に渡しただけの code、code の定数だけの比較は数えない。判断の側にある無関係な code の比較（`if (other.code === …)`）は通してしまう。401・404 などほかの status、`!response.ok` やほかの status の `!==` による受け皿（HIRANO-629 の修正前の形）、status を判定する関数（`isForbidden(r)`）、代入で後から入れた status、オブジェクトや enum の定数、取り込んだ表を `[response.status]` で引く形、`indexOf`・`Object.fromEntries`・`Map#set`、関数を参照で渡す `find` は見ない。code で分けた後の残りを status で受ける形は通すので、その API がその status で返す code を受け皿に寄せてよいかは確かめない。既存の18か所は、API がその status で返す code を確かめた理由と件数を試験の `REVIEWED_STATUS_ONLY` に固定し、増やさない。うち `CONSENT_REQUIRED` を権限の拒否に寄せている8か所と、残りの 403 を受け皿で受ける3か所は HIRANO-790 で直す（HIRANO-748） |
| 利用者の立場を含む値の寄せ間違い | 導入済み | `pnpm test:root`（`scripts/non-exhaustive-union-branch.mjs`、試験は `tests/non-exhaustive-union-branch.test.mjs`） | `apps/client/app` の `.ts`・`.tsx` を TypeScript の型で見る。対象は、`unauthorized`・`signed_out`・`identity_mismatch`・`consent_required`・`deletion_pending`・`maintenance`・`update_required`・`session_changed` のどれかを含む文字列の union（`SessionState["kind"]`・`AiRunPageError`・`TwoFactorFailure` など）。union に値が増えたとき、黙って既定の扱いに入る次の形を失敗にする。同じ値の `===`・`==` を `\|\|` で2つ以上つないだもの（`!==`・`!=` を `&&` でつないだもの、`!(…)` の否定、`(a && 別の条件) \|\| b` のように片側だけ条件がついたものも）、`has`・`includes`・`indexOf` に渡す一覧（文字列の中を探す `includes` は通す）、`case` の足りない `switch`（`default` があってもなくても）。対象の値かどうかは、前の `if` で絞られる前の宣言の型と、型ガードで絞った後の型の両方で見る。`const` や分割代入で受けた値は、元の値までたどる。union の別の形が同じ名前で立場の値を持つときも対象にする。`switch` の足りない `case` は、絞られた後の型で見る。すべての値を `case` に書く `switch` か `{ … } as const satisfies Record<値の型, 扱い>` の表にすれば通り、値が増えたときに型検査かこの検査が落ちる。見ないもの：1つの値だけの比較（HIRANO-784 の修正前の `!== "authenticated"` の行も。同じ関数の前の行で落ちる）、`if` を並べた連続の比較、入れ子の `?:`、比較の結果を `const` に入れてからつなぐ形、`?:` や関数を通して受けた後の絞られた値、`in`、`Map#get`・`Partial<Record<…>>` の表と `??`、`switch (true)`、正規表現、`some`・`find` のコールバック、型を `string` に広げた値、`apps/api`。`string` に広げた理由を一覧で分けている `mailAccessLost` と、理由を `\|\|` で分けている `textRunClosing`・`yourokuAccessDenied` は HIRANO-969 で直す。表の値の書き間違いも見ないので、扱いは試験で確かめる。表示済みの記録のような害のない一覧に当たったら、理由と件数を試験に固定して許可する（形は `tests/status-only-error-mapping.test.mjs` の `REVIEWED_STATUS_ONLY`）（HIRANO-806） |
| 受付不明の回復を画面ごとに書く分岐（recovery-outside-table） | 導入済み | `pnpm test:root`（`scripts/recovery-outside-table.mjs`、試験は `tests/recovery-outside-table.test.mjs`。全 App の挙動は `tests/acceptance-recovery.test.mjs`） | 受付不明のときの文と操作は `apps/client/app/acceptance-recovery/table.ts` の表だけに書く。App ごとの違いは、理由（`because`）のある型つきの例外としてだけ書ける。`apps/client/app` の `.ts`・`.tsx` を型で見て、その置き場の外で次の形を失敗にする（許可の表はなく、0件が条件）。1つ目は、受付不明（`acceptance_unknown`、実行の状態の `unknown`、画像の `unreadable` と受付の `conflict`、表の行が null かどうか）で分けた先に、`button`・`a` か、`on…`・`to`・`href` を持つ JSX か、`button`・`on…` を持つオブジェクトを置くもの（三項・`&&`・`\|\|`・if・早い return・続く case・否定・`includes`・const の別名・1つの式を返す判定の関数・`hidden` を含む。置いた自作の部品・関数・const の中身も、別のファイルまでたどる）。2つ目は、`confirmUnknown`・`discardUnknown`・`startOver`（開けない結果から入力へ戻る操作）と解除の操作を、置き場の部品以外へ渡すか（置き場のフックへ渡したときは、返ってきた関数の使う所まで見る）、部品の描画の途中やほかの関数のコールバックで呼ぶもの（改名・分割代入・オブジェクトの値・別のファイルの関数に包んだものも、使う所までたどる）。3つ目は、表の行の項目（`operations`・`notes`・`message`・`focus`）、受付不明の `situation`、`ACCEPTANCE_RECOVERY` を画面で読むもの。見ないのは、`let` に入れた判定、ほかの状態をすべて除いた残りの分岐、`unknown` を別の値へ写してからの分岐、switch の `default`、表の外の文だけを足す形、開けない結果（403・404）で画面ごとに入力を消す処理と文、読み直せる実行の「再確認」ボタン（`observation_failed`）。全 App の試験は契約の App の一覧から作り、表か画面の一覧に足りない App があると落ちる（HIRANO-975） |
| 最後の操作の時刻の使い方 | 導入済み | `pnpm test:root`（`tests/session-activity-equality.test.mjs`） | `apps/api/src` で `session.updated_at` を、読み取り（`AS session_updated_at`）と無操作の期限（`session.updated_at > …`）のほかに使うと失敗にする。操作の記録で進む時刻の一致を認可の照合に使うと、操作しただけの利用者を断るため（HIRANO-921）。`session` の表の別名、`session` の文の WHERE にある表名のない `updated_at`、読んだ行の `session_updated_at`・`sessionUpdatedAt`・`session.updatedAtMs` の `===`・`!==`（null・undefined・文字列との比較を除く）も止める。見ないのは、読んだ行の値を括弧・型の変換・関数で包んだ比較、分割代入で名前を変えた比較、`Object.is`、drizzle の `eq()` と `sql` への列の埋め込み、SQL の中で `session_updated_at`・WITH・副問い合わせの名前を経た比較、括弧より後ろの表名のない列名。実際に断られないことは `apps/api/tests/session-activity-race.test.mjs` が、照合の直前に操作の記録と権限の喪失を差し込んで確かめる |
| スキルが写したコマンド | 導入済み | `pnpm test:root`（`scripts/skill-command-copies.mjs`、試験は `tests/skill-command-copies.test.mjs`） | スキル（`.agents/skills`・`.cursor/skills` の `.md`）にある数値つきの設定が、同じコマンドの同じ設定としてほかの文書にもあれば、値が同じでも失敗にする。直し方は、正本を1つに決めてもう一方をリンクにする。見る設定は、`FUZZ_RUNS` のように `_` を含む環境変数（名前だけで比べる）と、リポジトリのスクリプト（`scripts/`・`apps/`・`packages/`・`poc/`・`.agents/` のファイルを直接か `node`・`python3`・`bash`・`sh` で呼ぶ形と、それに1段で開ける `package.json` の別名）の引数。コマンドは、スクリプトのパスとすぐ後ろの語（`run explore/ui-random-walk` など）で比べる。同じ行の後ろに離れて書いた引数（「`pnpm fuzz:api` を `--runs <回数>` で」の形）は、間が日本語と記号だけなら、別の話題の引数でも直前のコマンドのものとして読む。間に英数字の語があれば、別のコマンドが始まったと見なして読まない。過去の記録（`docs/harness/mistakes.md` と `docs/verification/`）は正本に数えない。見ないもの：スキル同士・文書同士の写し、数値でない値（`CI=true`、`--role owner`）、名前のない数、`gh`・`git`・`wrangler`・`npx`・`node --test`・`pnpm --filter` の引数、コマンドと別の行や表の列に置いた引数、文中の数（「30歩」。値を取らない引数のすぐ後ろにあると値と読む）、半角の引用符・角括弧・コロンに接した書き方、空白なしの `|` でつないだ値、英文やほかのコマンドに続く `scripts/…` の直接の呼び出し、値を取る `node` の引数の後ろのスクリプト、YAML の `名前: 値`、`.json` の例、文書の数とスクリプトの定数の一致（止める条件の数は `tests/fuzz-release.test.mjs` が `fuzzing.md` と照合する）。シナリオ名などの語は引数より前に書いたものだけを読むので、引数を先に書くと、別のシナリオと区別せず、同じシナリオの写しも見つけない（HIRANO-727） |
| 共有の補助関数の書き直し | 導入済み | `pnpm test:root`（`scripts/duplicate-helpers.mjs`、試験は `tests/duplicate-helpers.test.mjs`） | `apps/`・`packages/`・`scripts/`・`tests/helpers/` で、名前だけを変えて同じ処理をもう1つ書いた関数・モジュールの定数・正規表現を失敗にし、使うべき関数の場所と名前か、まとめる置き場所を出す。書いた場所から import できる1式の補助関数があれば、同じ式の書き直しも見つける。引数や変数の名前、型注釈、`export`、矢印と宣言の違いは無視し、演算子・プロパティ名・リテラル・組み込みや外部の関数の違いは別の処理とみなす。大きい関数では、このリポジトリの定数や関数を指す名前の違いも無視し、「参照先だけが違う」と違う名前を並べて、引数にしてまとめるよう出す。アプリのコードと、試験・スクリプトは別々に比べる（試験の期待値を実装から独立に保つため）。今ある重複は [duplicate-helpers-baseline.json](../duplicate-helpers-baseline.json) に載せた。重複を直した、写しを移動・改名した、共有の補助関数を新しく作ったときは、`node scripts/duplicate-helpers.mjs --sync` で一覧をそろえる。新しく共有した補助関数に置き換えられる前からの写しは、止めずに名前を出す（式の写しが前からあったかは、`origin/main` との分岐点の同じ関数で見る）。ファイル名と関数名の両方を変えた写しと、写しの式を含むファイルの移動と同じ PR で補助関数を共有した場合は、新しい写しとして止まる。共有すべきでない理由があるときだけ、理由を PR に書いて一覧に手で足し、足した行を人がレビューする。見つからないもの：文の並びや分け方を変えた書き直し、関数の一部だけの写し、SQL と TypeScript に分かれた同じ判定、短い関数と短い正規表現、参照先の名前が違う小さい関数、文字列や数値だけの定数、関数の中の定数と正規表現、`import.meta` を使う定数、分割代入や既定値つきの引数を持つ補助関数と同じ式、クラスのメソッド、無名のコールバック、型宣言と生成物のファイル、ルートの `tests/*.test.mjs`。これらはレビューで見る（HIRANO-729） |
| ルールの自己検査 | 導入済み | `node scripts/harness-check.mjs --self-test` | 20 rules caught their bad examples and spared their good ones |
| 画面文言の変更の取り残し | 導入済み | `pnpm check:copy-orphans`（`node scripts/copy-orphans.mjs`）。`pnpm verify` のほか、`tests/copy-orphans.test.mjs` が実際のブランチの差分に当てるので、CI の Root tests でも走る | main との分岐点から消えた画面文言が `.agents/skills/verify/`・`docs/`・`tests/` に残ると、ファイルと行を出して失敗する。実際に起きた #373（drive シナリオ4本）と HIRANO-656（手順書の一部だけの一致）を試験で再現した。手順は下の「画面文言の取り残し」 |
| 型チェック | 導入済み | `pnpm typecheck` | `pnpm verify` と CI の static ジョブで成功 |
| lint | 導入済み | `pnpm lint`（`oxlint --deny-warnings .`） | react プラグインの例外はアプリのファイルから全部外した。戻すと `tests/oxlint-config.test.mjs` が落ちる（HIRANO-523） |
| 依存の境界 | 導入済み | `pnpm check:boundaries` | `pnpm verify` と CI で成功 |
| 単体テスト | 導入済み | `pnpm test` | root・API・DB のすべてが成功する。成功件数は CI result が、取り込み元の `main` で最後に通った CI の件数と比べる（下の「テスト件数の下限」）。CI の API tests は、組の数を `ci.yml` の matrix で決めて並列で回す（HIRANO-528） |
| テスト件数の下限 | 導入済み | `pnpm test:root`・`test:api`・`test:db`（`node scripts/test-floor.mjs`）、CI result（`scripts/ci-result.mjs`） | 各 suite の skip・todo と読めない出力を失敗にし、CI では件数を job output に書く。CI result ジョブが root・API・DB の件数を、取り込み元の `main` で最後に通った CI が artifact `test-counts` に残した件数と比べ、下回れば失敗する（PR と `main` への push の両方）。下限のファイルは持たない（HIRANO-550、HIRANO-686。2026-12-28 の本人判断で自動の下限に変えた）。手順は下の「テスト件数の下限」 |
| 変更した分岐の試験 | 導入済み | CI の Changed branches are tested ジョブ（`node scripts/changed-branches.mjs`。`pnpm verify` には含まれない） | main から分かれたあとに変えた行の分岐のうち、root・API・drive のどれかの試験が実際に通った割合が 90% 未満なら失敗する。90% 以上でも、届いていない分岐をログに全部出す。差分にも注釈を付ける（GitHub の上限の10件まで。HIRANO-717）。範囲と限界は下の「変更した分岐の試験」 |
| ソース文字列の assert の上限 | 導入済み | `node scripts/source-assertions.mjs`（`tests/source-assertions.test.mjs` 経由で `pnpm test` に含まれる） | アプリのソースを読んで文字列を assert で調べる箇所を、ファイルごとの許可リストで凍結した。上限（載っていないファイルは 0）を超えると失敗する（HIRANO-681）。手順は下の「画面のテスト」 |
| push 前の検査 | 導入済み | `.githooks/pre-push`（`node scripts/pre-push.mjs`） | 一覧（[development.md](development.md#push-前の検査)）の検査が全部通らないと push できない（HIRANO-513、HIRANO-823） |
| 複製先との版のずれ | 導入済み | dev-base の `node scripts/harness-drift.mjs` | 4リポジトリの harness-check が同じ版で、各リポジトリの設定で自己検査が通る（HIRANO-519） |

### テスト件数の下限

- 下限の出どころ：CI が通ると、CI result ジョブが root・API・DB の成功件数と、試した内容（親と tree）を artifact `test-counts`（`test-counts.json`、保存は main が 90 日、PR が1日）に残す。下限にするのは `main` への push の記録だけで、PR の記録は main での使い回し（[github.md](github.md#main-での使い回し)）に使う。CI result は、試すコミットの第1親（PR ならマージコミットの `main` 側の親、`main` への push ならマージ前の `main`）から祖先を 20 コミットまでたどり、最も近い、push で通った CI の `test-counts` を下限にする。各 suite の件数がそれを下回ると失敗し、同じか多ければ通る。テストを足した PR がマージされて `main` の CI が通ると、その件数が次の下限になる。下限を手で上げる作業はない。
- どこで比べるか：`pnpm verify` などローカルの `pnpm test:<suite>` は、skip・todo と読めない出力だけを失敗にし、件数を表示する。比べるのは CI result（`main` の必須チェック）だけ。CI の各ジョブは `node scripts/test-floor.mjs` が件数を job output（`root_shard_1`・`api_shard_<番号>`・`db_shard_1`）に書き、API は全 shard の合計を比べる。件数がそろわないときも失敗にする。
- `main` への push：PR と同じくマージ前の `main` の記録と比べ、通ったときだけ記録を上げる。PR の CI の結果を使い回したときは、その PR の件数を比べて残す。落ちた実行の件数は下限にならない。マージの組み合わせで件数が減ったときは、ここで落ちる。
- 記録がないとき：たどった範囲の通った CI のどれにも `test-counts` がなければ（この方式を入れる前の `main`）、比べずに通し、そのことを CI result のログに出す。最も近い通った CI に記録がなく、それより前の CI にはあるときは、記録が途切れたとして失敗にする。記録が保存期間を過ぎて消えていたときは、比べずに通してログに出す（再実行は30日を過ぎるとできないので、止めない）。
- 新しい suite：記録にない suite は比べずに記録し、次から下限になる。記録にだけある suite は無視する。
- 下げる：重複したテストをまとめた、機能を消したなど、件数を減らす正当な理由があるときだけ、PR のコミットメッセージに `Test-Count-Decrease: <suite> <減らす件数> <理由>`（例 `Test-Count-Decrease: root 2 同じ入力の試験をまとめた`）を書く。宣言だけでは CI result は落ちる。人間が減らしてよいと判断したら、PR にラベル `test-count-decrease` を付け、CI result のジョブを再実行する。ラベルは人間だけが付け、エージェントは付けない。CI result は、ラベルのある PR で宣言した件数の範囲の減少だけを通す。`main` への push では、マージした PR にラベルがあるときだけ、その PR の宣言を使う。PR 本文には、減った件数、消したテストの名前、理由を書く。テストが落ちる、遅い、環境がないことは理由にしない。形の崩れた宣言と root・api・db 以外の suite は失敗にする。
- 積み重ねた PR：下の PR を squash でマージした後も、上の PR のコミット一覧には下の PR の元のコミットが残り、その宣言も数える。上の PR は `main` を取り込み直してから宣言を見直す。
- 読めないとき：GitHub の API を読めなかったときは CI result を失敗にする。一時的な失敗なら CI result のジョブを再実行する。
- 外す：`skip`・`todo` は件数の検査でも失敗にする。実行できないテストは外さずに人間へ報告する。

### 変更した分岐の試験

指摘の台帳で30回を超えて記録された `untested-branch`（足した分岐に試験がない）を、機械で止める検査。

- 数え方：試験を `NODE_V8_COVERAGE` 付きで回し（drive は Chromium の網羅率も取る）、`scripts/branch-coverage.mjs` が suite ごとの記録にまとめる。`scripts/changed-branches.mjs` が記録を合わせ、差分の行にある分岐だけを判定する。分岐は `if`（else がないときの偽の側を含む）、`?:`、`&&`・`||`・`??`、`case`、`catch`、くり返しの本体、関数。条件の行を変えたら行き先の全部を、中身の行だけを変えたらその行き先だけを見る。`return` などで早く抜ける `if` のあとの行は、その `if` の偽の側の中身として見る（`else` の側が抜けるときは真の側）。
- 対象：`apps/api/src`、`packages/*/src`、`apps/client/app`、`scripts/**/*.mjs`。変えていないコードの網羅率は問わない。DB tests は、測ったところほかの suite が届かない分岐に1件も届かなかったので記録しない（2026-12-28）。
- 落ちたら：一覧の分岐に試験を足すか、いらない分岐なら消す。90% を超えていても、一覧に残った分岐は1件ずつ、試験を足すか、足さない理由を PR に書く。変えた分岐が10件未満なら、1件の漏れで基準を下回る。どうしても試験できない分岐で落ちたら、基準（`MINIMUM_PERCENT`）を下げずに、理由を PR に書いて所有者に判断を仰ぐ。
- 手元で確かめる：試験を選んで回してよい。同じ場所に suite の名前を変えて記録を足すと合わせて数える。ソースを直したら、必ず `tsc -b` と試験からやり直す（記録は、集計したときのソースと結び付く。ビルド結果が古いことは、分岐の並びが変わったときだけ見つけて止める）。

```bash
rm -rf .artifacts/branch-coverage && pnpm typegen && pnpm exec tsc -b
NODE_V8_COVERAGE="$PWD/.artifacts/branch-coverage/raw" node --test tests/changed-branches.test.mjs
node scripts/branch-coverage.mjs root --raw .artifacts/branch-coverage/raw --out .artifacts/branch-coverage/records
node scripts/changed-branches.mjs --records .artifacts/branch-coverage/records
```

- 見ているのは「試験が通ったか」で、「結果を確かめたか」ではない。値を確かめずに通しただけの分岐も届いたと数える。
- drive の記録：Chromium の Profiler だけを使い、実行したコードの本文は、終わったあとに画面のサーバーから読み直す。Playwright の `page.coverage` はデバッガを動かすため、画面を何度も読み込むシナリオで約3倍の時間がかかった。Chromium は、ふつうは画面を読み込み直すと前の画面の回数を捨てる（RenderDocument）。起動の指定で止め、アプリのコードが届いた画面の読み込みの回数と記録の回数を毎回比べて、足りなければシナリオを失敗にする。起動の指定は Playwright 1.63.0 の `--enable-features` の既定値に足したものなので、Playwright の版を上げるときに見直す。この指定があるのは記録を取るときだけなので、CI の drive だけで落ちる・通るときは、この違いも疑う。画素を1つずつ処理するようなくり返しは、回数を数えるため約2倍遅くなる（ほかのシナリオの差は数秒まで）。Drive scenarios のジョブの上限は、記録を取る分と、Playwright の導入が遅いとき（284 秒かかった例がある）を見込んで 20 分にした。シナリオを回す step の上限は 13 分のまま。
- 数えないもの：
  - 分岐：`?.`、`??=`・`||=`・`&&=`、引数と分割代入の既定値、`do…while`、くり返しが0回の側、`default` のない `switch` のどれにも当たらない側、次の `case` に合流する空の `case`（V8 に回数がない）、SQL の条件。
  - 差分：行を消しただけの変更と、文字列の中も含めて空白だけの変更。
  - 実行：drive の API サーバー（workerd）が動かしたコード、drive で別ウィンドウに開いた画面。API の分岐は Node で動く API tests が数える。
- 別のファイルへ移したコードは、変えた行として数える。ファイルごと名前を変えたときは数えない。
- 届いたと数え過ぎることがある形：
  - 呼んだ先の例外や終わらない `await`・再開されない `yield` で途中で終わった関数の、`&&`・`||`・`??` の途中の項で決まる側と、else のない `if` の偽の側。V8 は例外で終わった場所を記録しない。`if` のすぐうしろに文があれば、そこまで進んだかを見て、たいていは区別できる。
  - くり返しの条件と更新式の `&&`・`||`・`??` のうち、本体を `break` や `return` で途中で抜けたとき。
  - 中に関数を書いた `for (let …;;)` を `return` や `throw` で抜けたときの、くり返しのうしろの `&&`・`||`・`??` の途中の項で決まる側と、else のない `if` の偽の側。
  - 評価されなかった式の中の `&&`・`||`・`??` の途中の項で決まる側。`o?.f(…)` の引数、使われなかった既定値、`??=` の右の項、前の `case` に当たったあとの `case` の式、クラスのフィールドの計算キー。V8 に回数がない場所なので、外側の回数で数える。
- 回数の読み方：V8 は、早く抜ける `if` のうしろの範囲を次の `&&` や `?:` で打ち切り、その先は外側の回数を返す。また、中に関数を書いた `for (let …;;)` のうしろでは、続きの回数を余分に数える。そのため、条件の回数はその場所の値を使わず、V8 が数え直した最後の場所（行き先の始まりか、`if`・くり返し・`switch`・`try` のすぐうしろの文）の値を使う。この読み方は、ランダムに作ったプログラムを別に解釈した答えと照合している。
- c8 を入れない理由：c8 も同じ V8 の記録を読むが、V8 は通った回数が周りと同じ範囲を省くため、c8 の表では「else のない `if` の偽の側に一度も行っていない」ことが分からない。構文木を使う `ast-v8-to-istanbul` は `if` の偽の側を数えるが、`a && b` で `a` がいつも真だったこと、`catch`、くり返しは分岐として数えない。そこで、分岐を TypeScript の構文木から並べ、V8 の回数を当てる形にした。依存は増えていない。

### 画面のテスト

`apps/client/app` の画面・部品・フックの新しいテストは、ソースの文字列ではなく、利用者から見える振る舞いを確かめる（HIRANO-681）。

- 部品とフック：`apps/client/dist/types/app/` のビルド結果を読み込み、`renderToStaticMarkup` で描画した HTML か、`tests/helpers/min-dom.mjs` の `installMinDom()` と `createRoot`・`act` で動かした DOM を調べる。例は `tests/ai-results-history-entry.test.mjs`。
- 画面の遷移・通信・見た目：`.agents/skills/verify/scenarios/` の drive シナリオで、実際の画面を操作して確かめる。
- ソース（`.ts`・`.tsx`）を読んで、その文字列を `assert.match`・`assert.doesNotMatch`、`includes`・`indexOf`・正規表現の `test` などで調べるテストは書かない。class 名の並び替えや書式の変更だけで落ち、振る舞いが壊れても通るため。CSS（`.css`）の値を調べるテストと、ソースを構文木や検査関数に渡した結果を調べるテスト（`tests/route-signed-out-branch.test.mjs` など）は対象外。

`tests/source-assertions.test.mjs`（`scripts/source-assertions.mjs`）が、テストファイルごとに、アプリのソースを読んだ値を assert で調べている箇所を数える。数えた件数が [source-assertions.allowlist.json](../tests/source-assertions.allowlist.json) の上限（載っていないファイルは 0）を超えると、ファイル名と行番号を出して失敗する。既存の分は、この許可リストで凍結した。

- 増やさない：上限を上げて通さない。許可リストの差分は PR のレビューで確かめる。
- 下げる：既存のテストを描画や drive に書き換えて件数が減ったら、`node scripts/source-assertions.mjs --write` で上限を今の件数まで下げる。`--write` は下げるだけで、上げることも、ファイルを足すこともしない。上限を超えたファイルがあるときは書き込まずに失敗する。
- 下げ忘れ：件数が減っただけでは失敗にしない（並行する PR の衝突を避けるため）。そのため、下げ忘れた分は、次に下げるまで同じファイルで増やしても検査を通る。
- 検査は構文木で値の流れをたどる近似で、すべての書き方を捕まえるわけではない。別名を付けた `readFile` や `createReadStream`、条件分岐の中の `assert.fail()`、ほかのファイルを経由した再 export などは数えない。数える書き方と数えない書き方は `tests/source-assertions.test.mjs` が固定する。逆に、ソースを入れた変数へ後から描画結果を代入し直したときなど、ソースでない値を数えることもある。そのときは変数を分ける。

### 画面文言の取り残し

`scripts/copy-orphans.mjs` は、`origin/main` との分岐点と作業ツリー（コミット前の変更を含む）を比べ、分岐点の版にあって今のどこにも表示されない文言を、追跡中と未追跡（ignore を除く）のファイルから行ごとに探す。どちらも空白を詰めて比べ、4文字以上のものだけを扱う。

| 探す場所 | 消えた文言の取り出し元 | 当たる条件 |
|---|---|---|
| `.agents/skills/verify/`（シナリオと手順書） | `apps/client`・`apps/api/src`・`packages/*/src` の日本語を含むすべての文字列（属性・定数・テンプレートを含む）と、下の行の文言 | 旧文言の全文か、全文を句読点・括弧・引用符で区切った語句が行にある。または、行の中でかぎ括弧・丸括弧（`.mjs` では引用符と正規表現の `/` も）に囲まれた文字列が、旧文言の一部だった |
| `docs/`・`tests/` | `apps/client/**/*.tsx` の JSX のテキストと、要素の子の式で表示する文字列（条件式の枝、`&&`・`||`・`??` の右辺） | 旧文言の全文が行にある |

- 見つかったら「古い文言『X』が path:line に残っています。新しい文言に直してください」と出して失敗する。シナリオの待ち合わせ、step の名前、検証レシピ、試験の期待値を新しい文言に直す。
- 次の行は直さず、`scripts/copy-orphans.kept.json` に `file`・`text`・`line`（行の本文。前後の空白は除く）・`reason` を書いて残せる：旧文言が画面に出ないことを確かめる行（`!text.includes("旧文言")` など）、画面側の文言を消しても API が同じ文言を返して表示し続ける行、前からある文字列だけで組み立て直して表示が変わらない行。効くのは書いたファイルの同じ本文の行だけで、行を書き換えるか消すと、項目を直すまで失敗する。
- 分岐点の `scripts/copy-orphans.kept.json` に既にある項目は、今回の変更には効かない。main に入った後の項目は不要なので、次の PR から消してよい。同じ行をもう一度残すときは `reason` を今回の理由に書き直す。
- 別のファイルや `.ts` の定数へ移した文言は、消えた扱いにしない。部品や定数へ分けて組み立てる形に変えた文言も同じで、日本語を含む今の2文字以上の文字列をつなぐと元の文言になり、そのうち1つ以上が分岐点のソースのどこにもなかったときに限る。
- `apps/client`・`packages` から消えた文言は、API に同じ文字列が残っていても消えたとみなす。
- 旧文言を記録として残す文書は探さない：`docs/harness/mistakes.md`、`docs/verification/`、`docs/requirements/v0.6/`、`docs/requirements/` の `*change-log*`、`LICENSE*`。
- `origin/main` が無いなど git が失敗したときは、理由と `git fetch origin main` の案内を出して失敗する。

次の直し漏らしは見つからない。

- 旧文言と同じ文字列が、今のソースのどこかに残っている。新しい文言が旧文言を含むとき、別の画面の文言・AI への指示文・ソースのコメントが同じ言葉を使うときが当たる。
- 手順書が旧文言を言い換えて書いている、行をまたいで書いている、または、かぎ括弧・丸括弧で囲まずに一部だけを書いている。
- シナリオの正規表現に `.*`・`(…)?`・`[…]` などがあるか、テンプレートに埋め込みがあり、旧文言の全文とも、句読点・括弧・引用符で区切った語句とも一致しない。
- 旧文言が3文字以下。正規表現の中のエスケープ（`\?` など）や JSX の実体参照（`&amp;` など）で全文が一致せず、記号で区切ると4文字以上の語句が残らないときも同じ。
- 文言は同じまま、画面の動きだけを変えた（#389 の2件）。
- main に入った後。比べるのは分岐点からの差分だけなので、取り残したままマージすると次の PR では出ない。

## 段階2：検証

| 手段 | 状態 | 置き場所 | 根拠 |
|---|---|---|---|
| ランタイム検証スキル | 導入済み | `.agents/skills/verify/`（手順は `references/runtime.md`） | 起動・doctor・前提データ・操作・証跡・cleanup の手順を書き、`pnpm drive` で最後まで実行している |
| 機能マップ | 導入済み | [harness/feature-map.md](harness/feature-map.md)、`.agents/skills/verify/features/` | `node scripts/feature-map.mjs --check` で「機能マップは最新（画面 17、レシピ 6）」。全画面がいずれかのレシピに属することを `tests/feature-map.test.mjs` が検査する |
| 検証用CLI | 導入済み | `scripts/verify-app.mjs`（`pnpm drive`、`pnpm drive:ci`） | `node scripts/verify-app.mjs suite` で「シナリオ 13 本: 成功 13 / 失敗 0」（2026-11-22、狭い画面と200%の文字を足したあと）。CI の Drive scenarios ジョブでも成功（PR #256 の時点は 9/9） |
| 合成モード | 導入済み | `launch --synthetic` | deploy と同じ Worker の入口（`apps/api/src/index.ts` の `createWorker`）に、確認メールと招待をローカルの受信箱へ書く配送と、園の API キーを確かめる AI 事業者の代わりに決まった答えを返す `scripts/verify-app-ai-keys.mjs` だけを差し込む（キーの判定・暗号化・保存は本物。HIRANO-811）。AI は `--ai-env` と同じ env（`AI_PUBLISHED_FEATURES`・`AI_FEATURE_CONFIG`）に、Worker の機能表（`WORKER_FEATURES`）の全機能を合成 Provider で受け付ける設定（`syntheticAiWorkerVars()`）を入れる。文章は固定の合成文面、画像は合成の Gemini 応答。受付後の実行も deploy と同じで、受付1回につき最大10件、ローカルでは毎時の cron が動かず、同じ冪等キーの再送では実行しない。外部への送信と実費はない（HIRANO-516、HIRANO-518、HIRANO-672） |
| CI の drive 証跡 | 導入済み | `.github/workflows/ci.yml` の Upload drive evidence、`scripts/drive-recording.mjs`（`run --record`） | 成否と時間切れにかかわらず `<run>/evidence/` を shard ごとの artifact `drive-evidence-N`（14日）に残す。drive の step は13分で切り、upload の時間を残す。判定のあと、失敗したシナリオを shard ごとに3本まで trace と動画つきで撮り直す（判定に使わない。撮り直しの目安＝判定した実行の所要時間 × 1.25 を足すと suite の開始から12分を超えるなら省く）。2026-12-15 に6シナリオで測ると、撮らない 273 秒、trace だけ 294 秒、動画だけ 285 秒、両方 304 秒（約11%増）。全シナリオで撮ると証跡は 95MB から約500MB（trace 平均6MB）になり、分割前の1つの CI の drive ジョブ（直近30回で 8〜13.5 分、上限15分）に収まらなかったため、成功したシナリオは撮らない。撮り直しは後から走るので、たまに落ちる失敗は再現しないことがある。trace と動画は入力値・Cookie・確認 Token を伏せずに含む。公開リポの artifact は GitHub にログインした人なら落とせるが、中身は CI の中だけで作って捨てる合成モードの利用者と Token なので、外で使える値はない（HIRANO-704） |
| ブラウザの表（リリースマトリクス） | 導入済み | `pnpm drive matrix`（`scripts/release-matrix.mjs`、試験は `tests/release-matrix.test.mjs`）、CI の Browser matrix | WebKit（iPhone 16・iPad Pro 11 の模擬）と Chromium（Pixel 7 の模擬）で `platform-main-flow`（ログイン→園の選択→メール返信と結果→ぬりえ→ログアウト、API の 4xx・5xx と応答なしは0件）を回す。2026-12-19 の CI で3行とも成功（19.9・11.8・6.9 秒）。表と実機の行は [release-matrix.md](release-matrix.md)（HIRANO-772） |
| a11y の機械検査（axe-core） | 導入済み（既定オフ） | `scripts/drive-axe.mjs`（`pnpm drive run <シナリオ> --axe`・`pnpm drive suite --axe`・`pnpm drive axe`、試験は `tests/drive-axe.test.mjs`） | `--axe` を付けると各 step で axe-core 4.14.1 をメインフレームだけに走らせ、違反を `NN.axe.json` に、件数を `summary.md` に出す。違反も検査そのものの失敗（遷移中など）も、シナリオの失敗にしない。証跡には規則・影響・selector（type・role・name 以外の属性値は伏せる）・check の ID・コントラストの数値だけを残し、要素の HTML と説明文は残さない。`--axe` 付きの所要時間は `durations` の表に取り込まない。CI の drive（`pnpm drive:ci`）では走らせない（本人決定 2026-12-14）。2026-12-16 にクラウド環境で全60本を回すと、`suite` は 784 秒、`suite --axe` は 847 秒（+63 秒、約8%）、証跡の増分は 56KB。違反は step ごとの規則の延べ数で serious 16・moderate 2、規則と画面の組で9件（一覧は HIRANO-557 のコメント）。表示の途中（motion-entrance の10%時点など）を撮った step はコントラストを低く測る。失敗にする段は別イシュー（HIRANO-557） |
| PRの検証成果物 | 導入済み | `.github/PULL_REQUEST_TEMPLATE.md`、[github.md](github.md#検証成果物) | `pnpm drive report` が、操作表、`pnpm verify` の検査ごとの結果とテスト件数、追加・変更したテストを出す（HIRANO-517、HIRANO-525、HIRANO-527） |
| 受け入れ判定 | 導入済み | `.agents/skills/verify/references/acceptance.md`、`scripts/acceptance-plan.mjs`（試験は `tests/acceptance-plan.test.mjs`） | 対象コミット・受け入れ条件・テスト用データ・見る範囲の既定と、FAIL・BLOCKED・PASS の順の判定規則を決めた。`acceptance-plan` は最新の main から `--head` で対象コミットの中身を git で読み、変更ファイルを機能マップの画面と import のつながり（client・CSS・シナリオの補助・検証ドライバ・client が使うパッケージ）で対応づけ、手元で回すシナリオと条件の判定表の枠を出す。2026-12-15 に PR #390（HIRANO-692、`7459eb2`）で回し、計画の9本と条件が名指しした `garden-switch-leave`、離脱確認の一時シナリオ（14 step）がすべて成功、`CI result` も success で PASS。同じ日に main の直近18コミットへ当てると、API・docs だけの変更は手元のシナリオ0本、画面やシナリオの変更は1〜16本、contracts・root・検証ドライバの変更は一括になった |
| プロパティベーステスト | 導入済み | 下の表 | 3フローの不変条件をランダムな操作列で検査し、`pnpm test` に含める |
| 状態遷移図 | 導入済み | [harness/state-charts/](harness/state-charts/) | AI実行・オフライン下書き・招待の3図。3図とも、図の辺とコードの遷移をテストで照合する。オフライン下書きは状態を持つ型がないので、実装の操作で観測した遷移を辺と比べ、あわせて「再送しない理由」の表と実装の型の一致も照合する |
| モデル検査 | 対象外（今は導入しない） | [harness/model-checking.md](harness/model-checking.md) | 判断は下の表のとおり。招待の TLA+ の試行は提案のままで、始めるかは所有者が決める |

### プロパティベーステストの対象

| 対象（関数・状態機械） | 性質（どの入力でも成り立つこと） | テストの場所 | 状態 |
|---|---|---|---|
| AI実行の遷移（`transitionRun`、`resolveRunReconciliation`） | 図にない遷移を起こさない。終端から戻らない。図の全辺を実装が持つ | `tests/ai-run-property.test.mjs` | 導入済み |
| オフライン下書き | ログアウト後に本人の下書きが残らない。再送しない理由の表と型が一致する | `tests/offline-draft-property.test.mjs` | 導入済み |
| 端末の後片付けとログインの重なり | 同じタブの中では、どの順で重なっても、その後にログインし直さない限り、利用者を指定して後片付けした人の下書き・印・園の選択が残らない。利用者を指定しない後片付けが混ざっても、印と園の選択は端末の利用者と一致する | `tests/offline-lifecycle-property.test.mjs` | 導入済み |
| 招待（ローカルD1上の招待API） | 観測した遷移がすべて図の辺で、図の全辺を観測する。旧Tokenで受け入れない | `apps/api/tests/invitation-property.test.mjs` | 導入済み |
| 期限切れの本文の削除（ローカルD1上の定時処理） | 残る本文は、期限の前の本文と共有、処理中の入力だけ | `apps/api/tests/expired-bodies-property.test.mjs` | 導入済み |

### モデル検査の判断

| フロー | 並行・再試行・時間の要素 | 壊れた時の被害 | テストで届くか | 判断 |
|---|---|---|---|---|
| 招待（再送・受け入れ・取消） | 複数の管理者・複数タブの同時操作、Token版の更新、期限 | 二重参加、旧Tokenでの受け入れ | 逐次のプロパティテストまで。全インターリーブには届かない | 試す価値が最も高い。TLA+ の試行を提案中 |
| AI実行と精算 | dispatch の再試行、受付不明、取消と reconcile の競合 | 二重課金、結果の取り違え | ドメイン関数と永続層の例示テストまで | 価値は高いが状態が大きい。招待の試行の結果を見て判断する |
| オフライン下書き | 複数タブの保存、ログアウト中の書込 | 下書きの消失・混入 | プロパティテストで端末内の組合せに届く | 対象外。今のテストで足りる |
| 園の選択・Session | 古い応答の反映 | 別園の内容の表示 | 世代番号の例示テストで届く | 対象外 |

判断の基準は dev-base の `docs/harness.md`「モデル検査の判断基準」を使う。

## 段階2の完了条件の照合

| 完了条件（dev-base の harness.md） | 状態 |
|---|---|
| この文書の段階2の各行が「導入済み」か「対象外（理由）」 | 満たす |
| 直近のPRが、機能IDごとの振る舞いの証拠を載せている | 満たす。#249〜#251 は、変更前と変更後の drive シナリオの aria スナップショットを比べて載せた |
| `maintain-verification-skill` で、機能マップと実際の操作が一致している | 満たす。2026-11-22 にスキルを実行した（HIRANO-536）。6レシピの文言をソースと照合し、`feature-map.mjs --check` は「画面 17、レシピ 6」でずれ0、合成モードの `suite` は13シナリオすべて成功で、6つの機能すべてを操作した。見つかった文書のずれ2件（合成Providerで実行できる App、園の管理画面のシナリオ）はレシピを直した |

## 段階3の前提条件の照合

dev-base の `docs/harness-phase3.md` の前提条件に対する、2026-11-22 時点の状態。「検証が決定論的である」の行は観測期間の終了後の 2026-12-11、人間のレビューの行は Codex の解約に合わせて 2026-12-03 に更新した。

| 前提 | 状態 |
|---|---|
| 段階1の検査が CI の必須チェックになっている | 一部。CI では全部回っている。ブランチ保護の必須チェックの設定は所有者が持ち、この文書からは確かめていない |
| baseline が縮み続けている | 満たす。raw-effect は 11 → 0、lint の例外はアプリから全廃、code-comment は 397 → 314 |
| 段階2の完了条件を満たしている | 満たす。上の表の3行がすべて「満たす」 |
| 検証が決定論的である | 満たす（観測期間 2026-11-21〜12-06 JST、HIRANO-537）。main に入ったコードで出た flaky は 0 回、分割後の打ち切りも 0 回。ただし PR で追加中の drive シナリオが、画面遷移のあとに応答本文を読む書き方で、タイミング次第で落ちる失敗（flaky 型）を2つの PR で計4回出した。どちらも PR の中で直してからマージした。同じ誤りの2回目なので、`scripts/drive-response-body.mjs`（`tests/drive-response-body.test.mjs` 経由で `pnpm verify` に含まれる）が、シナリオで `waitForResponse`・`waitForEvent("response")`・`on("response")`・`request.response()` で受けた応答の本文を読む書き方を止める（HIRANO-649）。同じ検査で、時間切れなしに止まりうる応答の `finished()` も止める（HIRANO-761）。観測期間の後に main で打ち切りが1件あった（下の「決定論性の観測」）。由来は、変数と後からの代入、`Promise.all` の分割代入（要素ごと）と添字、`race`・`any`、`then`・`catch`・`finally`、名前で渡した受け手と `waitForEvent` の `predicate`、応答を返す補助関数と応答を受け取る補助関数（同じファイルの中）、配列への `push`・`unshift`、request の `response()` まで追う。追わないのは、オブジェクトのプロパティに入れた応答（`allSettled` の `value` を含む）、`for…of`・`.at()`・`.find()` で配列から取り出した応答、配列リテラルでない `Promise.all` の引数、受け手の引数の分割とスプレッド、分割代入の式（宣言でない `[r] = …`）、ほかのファイルから import した補助関数、`scripts/verify-app.mjs` と `tests/helpers/`。値の流れの順序は見ないので、応答を入れた変数に後で別の値を入れても止める。応答と別の値に同じ恒等の補助関数を使うと、別の値の本文読みも止める。内訳は下の「決定論性の観測」 |
| エージェントのPRが人間のレビューで大きく直されていない | 様子見。これまでの「満たす」は Codex（別モデルの自動レビュー、2026-12-02 の解約で終了）の指摘が少数だったことを根拠にしていた。Codex も thermos や Opus のサブエージェントと同じくエージェントの実行で、人間のレビューには数えない。以後は所有者のレビューで、直された量と `mistake-to-rule` で仕組みに変えた割合を見る。判定する時点は所有者が決める |
| 秘密情報と権限が分かれている | 満たす。クラウド環境に本番の鍵はない。合成モードは外部へ送信しない |

自動マージ（段階3c）は、上の「一部」と「様子見」が解消し、所有者が明示的に決めてから始める。

### 決定論性の観測（HIRANO-537）

対象は 2026-11-21〜12-06 JST の CI（`.github/workflows/ci.yml`）の全 127 回で、GitHub Actions の API で集計した。CI は pull_request でだけ動き、main への push では動かない。

- draft の PR で全ジョブが skipped になった 60 回を除くと 67 回。HIRANO-528 で API tests を3分割する前が 3 回（成功 2、API tests の 15 分打ち切り 1）、分割後が 64 回（成功 53、失敗 5、cancelled 6）。
- 失敗 5 回のうち 4 回は flaky 型。PR で追加中のシナリオが、リンクやボタンで画面が遷移したあとに `waitForResponse` の応答本文を `response.json()` で読み、「Response body is not available for a response that was navigated away from」で落ちた。
  - HIRANO-565 の `shared-artifacts-visibility` が 3 回。同じ SHA（9ece14f）の 2 回でも落ちた行が違い（91 行と 115 行）、もう 1 回は 44 行で落ちた。本文を `fetch` で取り直す形に直してから #279 でマージした。
  - HIRANO-589 の `usage-empty` が 1 回。同じ形に直してから #295 でマージした。
  - 2026-12-11 の時点では残っていなかったが、その後 `auth-signed-out-quiet`（HIRANO-658）と `auth-invitation-session-check`（HIRANO-680）が同じ書き方で入った。HIRANO-649 で検査を足し、2本とも状態コードは応答から、本文は `page.evaluate` 内の `fetch` で取り直す形に直した。
- 残る 1 回は決定的な失敗。HIRANO-583 の `disabled-buttons` が、合成モードの run では確かめられない条件を求めていた。シナリオを直して通った。
- 観測期間の後の 2026-12-17、#451 の main の CI で `Drive scenarios (1/2)` が `staff-navigation` で止まり、再実行を含め2回13分で打ち切られた（#453 では通過）。#447 で入った応答の `finished()` が、取得の中断で requestfinished が来ないと時間切れなしに待ち続けたのが最も有力な原因で、`requestfinished` を待つ形に直して検査で止めた（HIRANO-761）。その後 CI では、画面が本文を読み終えて使った取得でも Chromium が requestfailed（net::ERR_ABORTED）を出して requestfinished が来ないことがあると分かり（#461 の CI で記録。仕組みは未特定）、完了はナビの `aria-busy="false"` で待つ形に替えて、`waitForEvent("requestfinished")` も検査で止めた（HIRANO-764）。
- 観測期間の後の 2026-12-29、#545 の CI で `Drive scenarios (2/2)` の `screen-transition` が1回落ちた。画面のつなぎの動きがある回とない回で、Enter から入力欄が出るまでの時間を5回ずつ測り、最短どうしを 50ms の差で比べていた。CPU が足りないと、動きの描画が入力欄の準備と CPU を取り合い、動きがある回の方が大きく伸びる（CPU を1つに絞ると手元でも3回に1回落ちた。CI の失敗も同じ原因とみられる）。動きの再生を止めたまま入力できるかを見る形に直し、`scripts/drive-timed-comparison.mjs`（`tests/drive-timed-comparison.test.mjs` 経由で `pnpm verify` に含まれる）が、測った経過時間どうしを比べるシナリオを止める（HIRANO-913）。見逃すと分かっている書き方は、その試験に置いた。
- 「決めた長さの時間」を操作の前から数えて CI でだけ落ちる形は、2026-12-27〜29 に3つのイシューで出た（HIRANO-789・816・855）。`pnpm verify` に含まれる2つの検査で止める（HIRANO-910）。シナリオは `tests/drive-scenario-guards.test.mjs` の `own-time-window` が、`requestAnimationFrame`・`performance.now()`・`waitForTimeout`・`setTimeout` などの時計を共有の部品（`support/frame-watch.mjs`）以外で使うと止める。`Date.now()` で測った時間を決めた上限と比べる形は止めない。API の試験は `scripts/storage-deadline.mjs`（`tests/storage-deadline.test.mjs`）が、本物の D1・R2（Miniflare）を使う試験に 1000ms 未満の時間の上限を書くと止める。見逃すと分かっている書き方は、それぞれの試験に置いた。3件の元の形は、どれも検査で落ちる。
- cancelled 6 回はすべて `concurrency.cancel-in-progress` で、同じ PR の次の実行が成功している。
- 再実行で通った実行は 1 回だけ。2026-11-22 の PR #263 で、Actions の利用枠・支払いが原因でジョブが始まらなかったもので、テストの非決定性ではない。
- 分割後の実行で成功したジョブの所要時間（分、最短〜中央値〜最長）は次のとおり。当時の上限は API tests (n/3) と Drive scenarios が 15 分（Drive scenarios は HIRANO-717 で 20 分にした）、ほかは 10 分（shard の結果を確かめるだけの集約ジョブ「API tests」は 5 分。2026-12-12 の HIRANO-650 で廃止し、判定は CI result に移した）。最長は API tests (2/3) の 9.2 分で、上限の約6割。Drive scenarios はシナリオの追加で伸び、12/5 以降は 5〜7.5 分（中心は 7 分前後）。この表は分割前の1ジョブの値で、2026-12-16 に13分の step 上限を超えたため、所要時間で2つに分けた（Drive scenarios (1/2)・(2/2)）。2026-12-30 に、遅い実行機で上限に当たったため3つにした（HIRANO-916）。API tests も同じ日に、遅い実行機に当たった (3/3) が、失敗した試験のないまま15分の上限で打ち切られたため、4つに分けた（HIRANO-927）。

| ジョブ | 最短〜中央値〜最長 |
|---|---|
| API tests (1/3) | 3.6〜4.7〜6.2 |
| API tests (2/3) | 3.7〜5.1〜9.2 |
| API tests (3/3) | 3.4〜4.6〜5.5 |
| DB tests | 2.5〜3.8〜4.4 |
| Drive scenarios | 1.6〜5.2〜7.7 |
| Root tests | 0.8〜1.2〜1.7 |
| Lint, boundaries, guardrails, and typecheck | 0.6〜0.8〜3.8 |
| Build Web and API workspaces | 0.6〜0.8〜0.9 |

## 未検証・対象外

- **実環境**: 実メールの到達、実 Provider の呼び出しと品質、実際の課金、remote の D1/R2、本番への反映。どれも合成モードとローカルの範囲外で、別の受入の Gate で扱う（HIRANO-421 の対象外の欄）。
- **ブラウザと端末**: Safari、Edge、iOS の実機、VoiceOver、OS の文字拡大。drive は Chromium だけを使う。
- **シナリオがまだない操作**: Session が確認ダイアログの途中で失効したときの扱い、招待の受け入れ中の主体切替、分かれていない古い形のメール結果の取込、AI 履歴のページング（HIRANO-421 の対応表を参照）。
- **既存のシナリオの対応**: 招待の期限切れ・別メール・参加済みの拒否は `garden-invitation-refusals`、Session の復元・期限切れ・ログアウト後の Cookie の再利用は `auth-session-lifecycle`、離脱確認の Escape・ブラウザの戻る/進む・hash は `ai-mail-leave-history`、再送・取消は `garden-invitation-manage`、履歴からの明示取込は `ai-mail-source-import`、園の切替と離脱確認は `garden-switch-leave`、AI 履歴の絞込は `ai-runs-filter`。狭い画面と200%の文字は `layout-reflow`、見出しの改行で文字が孤立しないことは `heading-line-break` で回す。
- **合成モードで実行できない App**: 画像の nurie・illust と renraku。入力と確認の画面までは `screens-smoke` で確かめる。
