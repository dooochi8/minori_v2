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
