# minori_v2 のランタイム検証

client（React Router SPA）と api（Cloudflare Worker / Hono）をローカルで起動し、Playwright で利用者と同じ経路を操作して証跡を残す手順。入口は `scripts/verify-app.mjs`（`pnpm drive <command>` と同じ）。機能ごとの操作は[検証レシピ](../features/README.md)、画面とUI要素の語彙は[機能マップ](../../../../docs/harness/feature-map.md)を使う。

## 前提

- Node.js 24 と pnpm 11、`pnpm install --frozen-lockfile` 済み。`node -v` が 24 でなければ、`docs/development.md` の「Node.js 24 とクローンの準備」に従う。
- Playwright は依存に入れていない。クラウド環境は導入済みのものを `createRequire` で読む。ローカルでは導入済みの `playwright` を `NODE_PATH` に通すか、`MINORI_PLAYWRIGHT_MODULE=/path/to/playwright` で場所を指定する。
- 起動は Web build を必要としない。API にはrun専用の空ディレクトリをアセットとして渡す（検証用の足場で、cleanup で消える）。

## Launch

```bash
node scripts/verify-app.mjs launch            # 既定: API 127.0.0.1:18787、Web localhost:15173
node scripts/verify-app.mjs launch --api-port 18788 --web-port 15174
```

- run ごとに `.artifacts/verify-app/<runId>/` を作る。`state/` に wrangler 設定、run専用の `AUTH_SECRET`、ローカルD1/R2を置き、migration を適用してから `wrangler dev --local` と `react-router dev` を別プロセスグループで起動する。
- 既存の `.dev.vars.development`、開発用D1、remote の D1/R2 は使わない。メール配送は `unavailable`。
- API は run専用のWorker入口（`state/local-entry.mjs`）で起動する。入口は `apps/api` の入口に、run ごとのトークン（`state/.dev.vars.development` の `VERIFY_APP_D1_TOKEN`）で守ったローカルD1の窓口 `POST /api/__verify-app/d1`（`scripts/verify-app-d1.mjs`）を足す。drive の seed・前提データ・D1 の照合はこの窓口を通し（`executeLocalD1`、30秒で時間切れ）、`wrangler d1 execute --local` を使わない（`tests/drive-scenario-guards.test.mjs` が止める）。別プロセスの workerd が同じ SQLite を書くと、API の書き込みと重なった時点で待たずに `SQLITE_BUSY` で落ちるため（HIRANO-762）。窓口は API と同じ D1 を通すので書き込みが順に並ぶ。
- `--synthetic` を付けると、同じ入口がさらに `apps/api` の `createApp` に、確認メールと招待の配送先としてローカルD1の受信箱 `verify_app_outbox` を、`mail`・`seisaku`・`youroku`・`geki`・`kotoba`・`otayori`・`denwa`・`hiyari`・`asobi`・`hattatsu`・`ehon` の実行に合成Providerとローカルのdispatch workerを差し込む。園の API キーの確認は、`scripts/verify-app-ai-keys.mjs` が AI 事業者の代わりに答える（`LOCAL_AI_KEYS` の値ごとに、確認できた・拒否・確かめられないが決まる。外部へは送らない）。暗号化の鍵は launch が毎回乱数で作り、`--synthetic` のrunだけに入れるので、それ以外のrunでは登録が閉じている。合成Providerは機能ごとに modelId（`synthetic-<機能>`）を分け、その機能の固定の文面を返す。`apps/api` のコード、本番の入口、本番の設定、秘密情報は変えない。生成した入口は cleanup で消える。
- 準備完了の判定は `GET /api/health` が 200 かつ Web の `/` が 200。120秒で応答がなければ自分で cleanup して失敗する。
- ポートが使用中なら起動しない。他人やほかの run のインスタンスを操作しないため。

## Doctor

```bash
node scripts/verify-app.mjs doctor [--run-id <runId>]
```

読み取りだけの確認。run が cleanup 前か、記録した pid が生きているか、API の health、Web から API への proxy、Web が minori の HTML を返すか、起動時と同じコミットかを `OK` / `NG` で出す。1つでも `NG` なら終了コード1。何かおかしいと感じたら最初にこれを実行する。コミットが変わっていたら launch し直す。

## 前提データ

```bash
node scripts/verify-app.mjs seed-user --verified --garden 検証ひまわり園 --role owner
```

- 登録は実際の `POST /api/auth/sign-up/email` を通す。メール確認と園の所属は、配送や管理APIがローカルにないため、上の D1 の窓口でローカルD1を直接更新する（`user.email_verified`、`organization`、`organization_states`、`member`、`membership_states`）。
- 作った利用者のメール・パスワード・園は `run.json` の `seeded` に残り、シナリオの `account()` が最後の利用者を返す。`--as <email>` で選べる。
- seed は前提づくりであり、登録・メール確認・招待の証跡にしない。

## Drive

```bash
node scripts/verify-app.mjs run <シナリオ名|ファイル.mjs> [--viewport 320x640 | --device iphone-6.9|ipad-13] [--as <email>] [--record] [--axe]
```

`--device` は `scripts/drive-devices.mjs` の端末（App Store の画面写真の枠）の画面の大きさ・画素の倍率・タッチで撮る。`--viewport` とは同時に使わない。App Store の画面写真をまとめて撮る入口は `pnpm store:screenshots`（[App Store の掲載情報の下書き](../../../../docs/app-store-listing.md)）。

`--record` は Playwright の trace（`trace.zip`）と、開いたページごとの動画（`video.webm`、2枚目から `video-2.webm`）を証跡に足す。trace は https://trace.playwright.dev に落とすか `npx playwright show-trace <証跡>/trace.zip` で開く。trace と動画は入力値・Cookie・確認 Token を伏せずに含むので、合成モードの使い捨ての利用者以外で撮った証跡は共有しない。

`--axe` は各 `step` で axe-core（`scripts/drive-axe.mjs`）の a11y 検査をメインフレームに走らせ、違反の規則・影響・対象の selector（type・role・name 以外の属性値は伏せる）・check の ID・コントラストの数値を `NN.axe.json` に保存し、`summary.md` に step ごとの件数と規則ごとの表を出す。違反があっても、検査そのものが失敗しても（`NN.axe.json` に `error`）、シナリオは失敗にしない。axe は表示の途中を撮った step のコントラストを低く測る。既定はオフで、CI の drive では走らせない（HIRANO-557。失敗にするのは別イシュー）。`suite --axe` で全シナリオに付け、`node scripts/verify-app.mjs axe [--run-id ID | --evidence DIR[,DIR]]` で規則と画面（機能マップの画面ID）ごとの一覧を Markdown で出す。

シナリオは `.agents/skills/verify/scenarios/` の ES module。既定の export は次を受け取る非同期関数で、`feature` と `screens` を名前付きで export する。

| 引数 | 内容 |
|---|---|
| `page`、`context` | Playwright の Page と BrowserContext（`baseURL` は run の Web、`ja-JP`、`Asia/Tokyo`） |
| `step(名前, { screen, fullPage })` | スクリーンショット、アクセシビリティツリー（`NN.aria.yml`）、URL を記録する。前の `step`（最初はシナリオの開始）と最後の操作（`goto`・`reload`・`setViewportSize`・`page.click` など Page の操作、Locator の `click`・`fill`・`blur`・`press`・`selectOption` など、`page.keyboard`・`page.mouse`・`page.touchscreen` の操作。一覧は `scripts/drive-checks.mjs` の `COUNTED_ACTIONS`）のうち後のほうから、この `step` までに判定が1つもなければ、step 名を出して失敗する。数える判定は `expect`、`expectNoProblems`、成功した `locator.waitFor()`・`locator.waitForFunction()`・`page.waitForURL()`・`page.waitForFunction()`。`login`・`signedInHome` などの補助関数の中の待ちも数える。操作より前に始めた待ちと、別のページ（`context.newPage()`）の Locator の待ちは数えない。`evaluate` の中での click、CDP（`Emulation.*`）、`context.clearCookies()`、ElementHandle、別のページでの操作は操作として数えないので、その後は自分で判定を足す。撮る位置を合わせる `locator.scrollIntoViewIfNeeded()` は、画面の状態を変えないので操作として数えない。条件分岐や0件の繰り返しで飛ばされた判定、失敗して握りつぶした待ちは数えない。判定の中身が空振りしないか（測る対象が0件でも真にならないか）は数えられないので、測る前に対象を `waitFor` で確かめる。数えた回数は `result.json` の各 step の `checks`（HIRANO-707） |
| `login(account)` | `/login` でログインし、`/api/auth/sign-in/email` の状態コードを返す。呼ぶたびに送信元 IP（`cf-connecting-ip`）を替えるので、別の端末からのログインとして数える。同じ端末の連続ログイン（10秒あけずに続けて3回までの制限）は、2回目からボタン「ログイン」を直接押して作る |
| `account(email?)` | seed した利用者 |
| `logout()` | `/login` の「この端末からログアウト」でログアウトし、ボタン「ログイン」が出るまで待つ |
| `registerVerified({ name, email, password })` | `--synthetic` のrunで、画面から登録し、受信箱の確認リンクで確認してログインする |
| `expect(条件, 文言)` | 条件が偽なら失敗にする |
| `expectNoProblems(見出し, 問題の配列)` | 判定として数えるが、問題があってもその場では止めない。シナリオの最後に（途中で止まったときはその失敗と一緒に）、`見出し: 問題` の形でまとめて失敗にする。幅や端末ごとに測った結果を全部出したいときに使う |
| `seed(options)`、`joinGarden(利用者, { garden, role })`、`addMember(利用者, 園, 役割)` | シナリオの中で利用者を作る、その利用者の新しい園を作る、既存の園（`seed` の戻り値の `garden`）へ所属を足す。どれも Promise を返すので `await` する |
| `grantOperator(利用者)` | その利用者を運営者表（`platform_operators`）に入れる。`/ops` の検証に使う。`await` する |
| `expireSessions(利用者)` | その利用者の Session（D1 の `session`）の作成と最終利用を、API の絶対期限と無操作期限の長いほうと1分だけ前へずらし、API の判定で期限切れにする。期限は `apps/api/dist/auth.js` から読む。`expires_at` は動かさない。直接は呼ばず、下の `watchApi` を通す |
| `expireInvitations(利用者, 園)` | その園のその利用者宛ての受け入れ待ちの招待の送信・更新・期限の時刻を「有効期間と1分」だけ前へずらし、期限切れにする。`await` する |
| `expireSupportGrants(運営者)` | その運営者に出ている期限内のサポート閲覧の許可の発行と期限の時刻を同じ幅だけ前へずらし、1分前に期限切れにする。`await` する |
| `failAiKey(園, 事業者, { kind, status })` | その園の `anthropic` か `google` のキーに、実行の失敗（`billing_blocked` など）と状態（`usable`・`needs_check`）を記録する。合成 Provider はキーを使わないので、実行の失敗の表示はこれで作る。`await` する |
| `setMonthlyAiCost(園, 円)` | その園の今月の AI の利用額（見積もり）に、決めた額の行を1つ置く。呼び直すと置き換える。合成 Provider の額は1円に満たないので、知らせる額・止める額に達した園はこれで作る。`await` する |
| `feedbackRows(利用者)` | その利用者の評価（`feedback_submissions`）を run_id 順に返す Promise。`await` する。本文は返さず、`rating`・同意の有無（`has_consent`）・写しの有無（`has_snapshot`）だけ |
| `outbox(種類, 宛先)` | `--synthetic` のrunで、受信箱の最新のリンク（`verification` または `invitation`）を相対URLで返す |
| `run`、`options` | `run.json` の内容とコマンドの引数 |

操作は `getByRole` と `getByLabel` で行い、名前は機能マップの「画面ごとのUI要素」から取る。新しいシナリオを書いたら、[検証レシピ](../features/README.md)のシナリオ表と該当レシピの `Driving it with verify-app` に追記し、[所要時間の表](#suiteci-と同じ一括実行)に足す。別のタブは [`support/tabs.mjs`](../scenarios/support/tabs.mjs) の `withNewTab`（自分で開く）か `withOpenedTab`（リンクなどで開く）を使う。どちらも、開いた後の処理が失敗してもタブを閉じる。直接開く・待つ形は `tests/drive-scenario-guards.test.mjs` が止めるが、`window.open`、`context.pages()`、改行をはさむ呼び出しは見ない。

`expireSessions` と `expireTermsConsent` は、画面の読み込みが残っているうちに呼ぶと、後から API へ届いた要求が先に拒否を受け取り、結果が変わる。[`support/api-requests.mjs`](../scenarios/support/api-requests.mjs) を通す。最初の画面を開く前に `const changeAfterAnswers = await watchApi(context)` とし、`await changeAfterAnswers(expireSessions, 利用者)` の形で1回だけ変える。それまでの API の要求はシナリオが中継するので、画面が取り消した要求や前の画面の要求の応答も待てる。中継している要求が残ったままタブを閉じると、ブラウザが同じ要求を中継の外で送り直す。足したタブは、閉じる前に `about:blank` へ移る `withNewTab`（[`support/tabs.mjs`](../scenarios/support/tabs.mjs)）で開く。変える間の新しい API の要求は失敗させ、終わると中継を外す。先に読み込みの完了を画面の表示で待つ。`page` は `about:blank` へ移さない。CI の実行記録（`scripts/drive-coverage.mjs`）が画面の読み込みの数と合わなくなって落ちる。`page.route` で扱っている要求は中継を通らないので、外してから呼ぶ（HIRANO-846）。

シナリオを書く時に2回以上繰り返したミスは次の3つ（消し方は[台帳の決まり](../../../../docs/harness/mistakes.md#スキルに書くとき)）。

- **保存の完了は、保存が終わったときだけ出る表示か応答で待つ。** 保存中にも同じ値になる状態（並べ替えの端でも保存中でも `aria-disabled="true"` になる、など）では待たない。保存した値を API で読む前と、次の操作の前が当たる。根拠 #402・#413: home-favorites が保存の途中で値を読み、保存中の `aria-disabled` を完了と見なして、CI で2回落ちた（`requestfinished` と `finished()` の待ちは `scripts/drive-response-body.mjs` が止める）。HIRANO-979: 版の保存中で無効の「件名をコピー」を押して落ちた。押せるボタンは `locator.click()`、無効のボタンは [`support/press.mjs`](../scenarios/support/press.mjs) の `pressDisabled` で押す。`locator.press()` は有効になるのを待たない。
- **位置・大きさを測る前に、[`support/motion.mjs`](../scenarios/support/motion.mjs) の `settleMotion` で動きの終わりを待つ。** 根拠 #408・#480: 入りの動きの途中の寸法を測る形で出し、#480 は録画のときだけ1回落ちた。
- **同じ画面の同じ欄を集める処理は1つにする。** 確認を足す前に、同じシナリオに同じ欄を選ぶ処理がないかを見て、あればそれを絞り込んで使う。根拠 HIRANO-911・HIRANO-917: `ai-compose-check-focus` に確認を足すたびに、必須の欄の一覧を別の選び方で集め直した。

## Evidence

- 出力先は `.artifacts/verify-app/<runId>/evidence/<時刻>-<シナリオ>/`。`summary.md`（操作と結果の表、コンソールエラー、5xx 応答、失敗内容）、`result.json`、`NN.png`、`NN.aria.yml`、ブラウザを閉じる前に分かった失敗の `failure.png`。
- 実際の利用者経路を通す。内部の setter やテスト専用エンドポイントで状態を作らない（前提データの seed と、`--synthetic` の受信箱の読み取りは除く）。
- 証跡のURLに含まれる `token` は `redacted` に置き換える。
- 操作とその結果の両方を残す。最終画面だけを成功の根拠にしない。画面の表示と一緒に API の状態コードや Cookie などの副作用を確かめる。
- PR には `summary.md` の内容とスクリーンショットを貼る。PRへの載せ方は [GitHub手順の「検証成果物」](../../../../docs/github.md#検証成果物) に従う。動画や証跡ファイルを Git に入れない（`.artifacts/` は無視設定済み）。
- 失敗・未対応・未実施を成功として報告しない。

## Report

```bash
pnpm verify > .artifacts/verify.log 2>&1; pnpm drive report --verify-log .artifacts/verify.log --verify-exit $? > .artifacts/report.md
```

- 直近の run（`--run-id` で選べる）の `evidence/` にある全シナリオの `result.json` と、渡した `pnpm verify` のログから、PR本文の「検証成果物」を Markdown で標準出力へ出す。見出しは [PRテンプレート](../../../../.github/PULL_REQUEST_TEMPLATE.md) と同じ順。
- report は `pnpm verify` を実行しない。ログはファイルのパスで渡す。終了コードはログに残らないため `--verify-exit` で渡す。渡さなければ成功として書かない。`--verify-log` がなければ未実行と書く。
- テスト結果は、`package.json` の `verify` スクリプトの検査ごとの成功・失敗・未実行、`node --test` の件数と内訳、失敗したテスト名と pnpm のエラー行。
- 操作手順と結果は、シナリオごとの結果・画面サイズ・コンソールエラーと5xxの件数・操作の表。スクリーンショットはファイルのパスの一覧だけを出し、画像を埋め込まない。
- seed した利用者のメール・パスワード、`AUTH_SECRET` は出さない。URL とエラー文の `token` は `redacted` に置き換える。
- 「追加・変更したテスト」は、`--base`（既定は `origin/main`）との merge-base からの差分で出す。作業ツリーの変更と未追跡のテストファイルも含む。起点を取れないときはそう書くので、手で埋める。
- 「未対応の入口と理由」とスクリーンショット・状態遷移図のチェックは、作成者が埋める。cleanup の前でも後でも使える。

## Cleanup

```bash
node scripts/verify-app.mjs cleanup [--run-id <runId>]
node scripts/verify-app.mjs list
```

- 記録した pid のプロセスグループだけに SIGTERM、10秒で終わらなければ SIGKILL を送る。プロセス名で kill しない。
- `state/`（ローカルD1/R2、設定、秘密値）を消し、`run.json` に `cleanedAt` を書く。`evidence/` と `logs/` は残す。
- 失敗した試行のあとも必ず cleanup する。`launch` が準備完了前に失敗した場合は自動で cleanup 済み。

## Suite（CI と同じ一括実行）

```bash
pnpm drive:ci                # node scripts/verify-app.mjs suite
pnpm drive:ci --shard 1/3    # 3組に分けた1組目だけ
```

- 合成モードで起動し、`seed-user --verified --garden 検証ひまわり園 --role owner` 相当の owner を seed して、`scenarios/` の全シナリオを名前順に回す。最後に必ず cleanup する。
- `--shard N/M` は、`scripts/drive-durations.json` の所要時間（秒）で全シナリオを M 組に分け、N 組目だけを回す。重いシナリオから順に、見積もりがいちばん軽い組へ入れる。
- 所要時間の表（`scripts/drive-durations.json`）の更新：シナリオを足したら、そのシナリオを回した run で `node scripts/verify-app.mjs durations --run-id <run> --out scripts/drive-durations.json` を実行し、表に足す（足りないと `tests/drive-shards.test.mjs` が落とす）。表にあるシナリオの秒は、3回以上測ったときだけ中央値で置き換わる（実行機の速さは回ごとに違い、1回の値だと速さの差が表に混ざる）。組の偏りが目立ったら、直近の CI 3回以上の artifact `drive-evidence-N` をすべて展開し、`--run-id` の代わりに `--evidence <展開先>,<展開先>,…` で一度に渡す。所要時間は、成功した判定の実行の、ブラウザの起動から終了まで。
- 時間切れの見込み：`tests/ci-workflow.test.mjs` が、いちばん重い組の見積もり × 1.3 ＋ 30秒が step の上限13分を超えると落とす。1.3 は、2026-12-30 までの 通った CI 25回と時間切れの1回で、表に対していちばん遅かった組の 1.27 倍を切り上げた値、30秒は起動と後始末の実測（15〜29秒）の切り上げ。測り直さずに下げない（HIRANO-916）。
- `--evidence` のディレクトリは1つずつ確かめ、どれか1つでもない・読めない・シナリオの `result.json` が1件もないときは表を出さずに終了コード 1 で止まる（片方の artifact だけで表を上書きしないため。HIRANO-736）。消したシナリオの行は `tests/drive-shards.test.mjs` が落とす。
- 1本でも失敗したら終了コード 1。結果の行は `シナリオ N 本: 成功 X / 失敗 Y（名前）`。
- どこも待っていない失敗（`const response = page.waitForResponse(…)` を await する前に別の操作が失敗した、await を忘れた、`route` の処理の中で失敗した、など）も、そのシナリオだけの失敗になる。残りのシナリオと撮り直しは続き、`summary.md` の「失敗」に理由を書く。起きてから35秒たっても終わらないシナリオは打ち切り、残った処理が `seed` や D1 の補助を呼んでも断る。結果を書いたあとに届いた分は、シナリオ名と理由を標準エラーに出して終了コード 1 にする（HIRANO-836）。
- 結果の行を出したあと、失敗したシナリオを3本まで `--record` で撮り直す。撮り直しは判定に使わず、`summary.md` に判定した実行の場所を書く。撮り直しの目安（判定した実行の所要時間 × 1.25）を足すと suite の開始から12分を超えるときは、そのシナリオの撮り直しを省く。CI の step の上限13分から cleanup の1分を残した枠で、`tests/ci-workflow.test.mjs` が上限との差を確かめる。
- CI の「Drive scenarios (N/M)」ジョブは `--shard N/M` でこれを並列に実行し、成否にかかわらず証跡を artifact `drive-evidence-N` に残す（[docs/verification.md](../../../../docs/verification.md) の「CI の drive 証跡」）。シナリオを足すと、CI でも自動で回る。合成モードが要らないシナリオも同じ run で回る。

## 失敗したとき

- `logs/migrate.log`、`logs/api.log`、`logs/web.log` を読む。
- API が起動直後に終了する: `api.log` の wrangler のエラー（設定、ポート、workerd）を見る。
- 園が「園情報を表示できません」: seed の5表が揃っているか、`seed-user` の出力を確かめる。
- `ERR_MODULE_NOT_FOUND` / Playwright が読めない: 前提の Playwright の場所を確かめる。

## 既存の検査との関係

`pnpm verify`（lint、境界、harness、型、テスト、build）は必須のまま。ランタイム検証はその代わりではなく、画面や挙動を変えたときに追加する。CI では「Drive scenarios (N/M)」ジョブが `pnpm drive:ci --shard N/M` で全シナリオを M 組に分けて並列に回す。ドライバ自体の単体テストは `tests/verify-app.test.mjs`、機能マップのずれは `tests/feature-map.test.mjs` で、どちらも `pnpm test` に含まれる。
