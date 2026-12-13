# Cookie Session HTTP harness

外部依存なしのNode HTTPサーバーで、Cookie Session案のサーバー側契約を検査する。
これはブラウザCookie jarやWKWebViewを模倣しない。`Cookie`と`Origin`をテストクライアントが明示的に送るため、成功してもiOS実機でCookieが受理・永続化・再送される証拠にはならない。

```sh
PATH=/Users/norihitohirano/.nvm/versions/node/v24.11.0/bin:$PATH \
  node --test poc/ios-auth/cookie/harness.test.mjs
```

手動起動:

```sh
PATH=/Users/norihitohirano/.nvm/versions/node/v24.11.0/bin:$PATH \
  node poc/ios-auth/cookie/harness.mjs
```

検査対象は、Cookie属性、完全一致Originのcredentialed CORS、preflight、CSRF、サーバー失効・期限切れ、逐次NDJSON、切断後の最終結果取得、runのSession所有権である。全て合成Tokenを使い、値をログ出力しない。

このPoC testはrootの`pnpm test`対象外である。repository全体の検証とは別に、上記`node --test`を必ず実行する。

## 実createAppとブラウザCookie jarの試験

HIRANO-658 以降、製品の`createApp`はログアウト後と上流で失効したSessionの`get-session`へ200 `{"status":"signed_out"}`を返す。`runtime-browser.mjs`は変更前の401を期待したままなので、回し直すときはその2か所を読み替える。

`runtime-fixture.mjs`は製品の`createApp`とBetter Authを変更せず、使い捨てMiniflare D1で起動する。確認メール配送だけをメモリ捕捉に置き換える。制御用の認証bypass APIは作らない。
`runtime-browser.mjs`は専用persistent Chromium profileで登録、確認、ログイン、Session確認、reload、新規page、ブラウザ終了と再起動、logout、D1期限注入、Origin負例を試験する。ブラウザのCookieを`addCookies`や手動`Cookie`ヘッダーで設定しない。別枠のNode負例と旧Cookie再送だけは明示Cookieを使う。
`runtime-checks.mjs`は観測したcross-origin GETのCookie付き200とJS読取り拒否を合わせて判定し、browser記録終了に失敗してもfixture停止を試行する。判定・停止の負例は`node --test poc/ios-auth/cookie/runtime-checks.test.mjs`で実行する。

前提はNode24、固定lockの依存、OpenSSL、既存PlaywrightとChromiumである。新規依存は追加しない。まず`pnpm install --frozen-lockfile`と`pnpm typecheck`で生成型を用意し、`pnpm exec tsc -b`で製品distを生成する。`pnpm verify`でもこれらを含めて検査できる。

専用WTのrootで、新規出力先を指定して実行する。

```sh
PATH=/Users/norihitohirano/.nvm/versions/node/v24.11.0/bin:$PATH \
  node poc/ios-auth/cookie/runtime-browser.mjs \
  "$PWD/tmp/hirano390-cookie-runtime-run"
```

PlaywrightとChromiumの既定pathは既存ローカル検証環境に合わせている。別環境では`PLAYWRIGHT_MODULE`に既存Playwrightの絶対path、`CHROMIUM_EXECUTABLE`に既存Chromium executableの絶対pathを指定する。
5990と5991が空いている必要がある。サーバーは127.0.0.1だけでlistenする。HTTPSの一時自己署名証明書は専用contextとloopbackのNode要求だけで許容し、OS truststoreは変更しない。

`report.json`に実status、Cookie属性、値をmaskしたD1比較、source hash、動画pathとhash、停止結果を保存する。`trackedDiffHash`はGit追跡済み差分だけのhashであり、未追跡コードの識別には`sourceHashes`を使う。各browser lifetimeの動画は連続だが、ブラウザ終了前後は別動画である。新規pageも別動画になる。動画はローカル保存のみで、Git追加やAPI uploadをしない。

出力先の`private/`は秘密鍵と認証Cookieを含む専用profileを保持する。出力全体をGit追加、公開、共有しない。調査後の削除は対象を確認して別途行う。runnerはブラウザ、HTTPS server、Miniflareをfinallyで停止する。私有ファイルの削除は行わない。

失敗時の停止確認には、新規出力先と`POC_INJECT_VIDEO_FINALIZE_FAILURE=1`を指定する。実ブラウザを終了した直後に動画path取得の失敗を試験注入する。この実行はexit 1、`ok:false`と記録され、fixture停止は継続する。通常成功や実ブラウザの自然障害として扱わない。

これは最小の試験ページであり製品ログイン画面ではない。ストレージ非露出検査の範囲もこのページに限定する。`productionrunnable:false`を維持し、iOS・固定開発host・方式選定・本番TLSを合格にしない。実観測は[検証記録](../../../docs/poc/ios-auth-cookie.md)を参照する。
