# iOS Cookie Session 事前調査・試験準備（HIRANO-390）

更新日: 2026-10-19（JST）。2026-09-22の事前調査は下部に保持する。

対象: REQ-AUTH-02、REQ-API-02、T-AUTH-02、T-STREAM-01

状態: **方式未選定・iOS実機未検証**

## 2026-10-19の隔離local runtime観測

固定main `17e8a17a021d08a527d5086ec4854253194e68f7`の実`createApp`、Better Auth `1.7.5`、Miniflare `5.20260918.0-alpha`とローカルD1を使った。製品の認証設定、Origin検査、CSRF検査は変更していない。
HTTPS `https://127.0.0.1:5990`と別Origin `https://127.0.0.1:5991`を専用headless Chromium `151.0.7922.34`で操作した。Nodeは`v24.11.0`、`NODE_ENV`は未設定、`APP_ENV=development`、`AUTH_TRUSTED_ORIGIN=https://127.0.0.1:5990`である。
TLSは1日有効の一時自己署名証明書で、検証緩和は専用browser contextとloopbackのNode要求に限定した。OS truststoreと共有ブラウザを変更していない。通常の信頼済み証明書やCloudflare固定hostの検証ではない。

### CookieとSession

発行されたCookieは1個で、`better-auth.session_token=<masked>; Max-Age=2592000; Path=/; HttpOnly; SameSite=Lax`だった。Domain指定はない。ブラウザjarではdomain `127.0.0.1`、`httpOnly=true`、`secure=false`、`sameSite=Lax`を観測した。
**HTTPSであっても、この開発設定ではSecure属性が付かない。** Better Authの実装は`advanced.useSecureCookies`、`baseURL`、production判定から属性を選ぶが、製品`auth.ts`は前二者を指定していない。本PoCは設定を変更せずこの結果を記録する。Secureや第三者Cookieの成立、本番安全性を合格にしない。

| 操作 | 実観測と証拠の範囲 |
|---|---|
| 未認証Session GET | 401 |
| 登録と確認 | ブラウザ登録202、配送1件をlocal memoryで捕捉、実確認APIへNode HTTPSで送信して200。外部メール送信なし、確認Tokenをpage JavaScriptへ渡さない |
| ログインとSession GET | 200。jar内の署名CookieとD1 tokenの対応をメモリ内で照合。reportは値maskとSession ID hashのみ |
| reload、新規page、同profileブラウザ再起動 | Cookie注入なしで200、同一D1 Session ID。端末やアプリ再起動ではない |
| ログアウト | 200の後、ブラウザGETと旧CookieのNode再送は401。D1 Sessionは0件 |
| 期限失効 | local D1の`expires_at`を過去へ試験注入し、旧contextと旧Cookie再送が401。自然な30日経過の観測ではない |
| JS非露出 | 試験ページの`document.cookie`は空。localStorage、sessionStorage、IndexedDB内に既知のCookie・Session token・確認Token・passwordを検出しない。製品画面、native bridge、profile disk、crash logの監査ではない |

### OriginとCSRFの負例

Node HTTPS試験はブラウザjarとは別で、手動Cookieを送る。`session/activity`、`sign-in/email`、`sign-out`の各POSTに未許可、欠落、`null` Originを送る9件は403で、前後のD1 Session行は不変だった。許可OriginとCookieでactivity POSTは200となり同一Sessionの`updated_at`だけが進む。許可OriginでもCookieなしは401、Session行は不変だった。
有効Cookie付きGETは別Originを付けても200だが、`Access-Control-Allow-Origin`はない。GETを一律403とする仕様とは解釈しない。

実ブラウザの別portはsame-siteかつcross-originであり、WKWebViewのthird-party条件ではない。`credentials:include`のsimple POSTではCookieが実送信され、サーバー403、JS応答はopaqueのstatus0だった。JSON POSTのpreflightはCookieなしOPTIONS 404で、POST本体は送信されない。GETはCookie付きでサーバー200だが、JSでの読取りはCORSにより拒否された。全体の前後でD1 Session行は不変だった。
これらの観測はCookie、Origin検査、CORSの役割を区別するものであり、CORSだけを認可境界として扱わない。

### 再現と証拠

追加した[実行手順](../../poc/ios-auth/cookie/README.md)とrunnerはrootの`pnpm test`対象外なので専用実行が必要である。
ローカル原本は専用WTの`tmp/hirano390-cookie-runtime-20261019/`へ保存し、動画、鍵、profileをGitへ追加しない。
`report.json`はinput SHA、実行したrunner・fixture・判定moduleと製品distのSHA-256、日時、実status、maskしたD1行、Cookie属性、各動画のhashとbytes、browser/server/Miniflareの停止を対応付ける。ブラウザ再起動前後と新規pageの動画は分割し、途切れのない1本とは報告しない。

初回`run-01`はSecure属性が付くという試験側の想定が誤って失敗した。設定を変更せず、属性を観測する形へ訂正した。`run-02`はPlaywrightのrequest routing下で期待したOPTIONSが観測されず失敗した。ネットワーク介入を除いた`run-03`でOPTIONS 404とPOST未送信を観測し、Cookie本体、再起動、logout、期限、Origin負例が通った。旧失敗と動画を残し、新成功へ書き換えていない。
初期の直接`tsc -b`は生成済みCloudflare型がなく失敗した。標準`pnpm verify`のtypegenを使い、製品コードは変更しない。
`run-04/report.json`は新規pageとmaskしたD1行の記録も含めて成功した。その版の独立2レビューで、GET200の観測を成功条件へ入れることと、動画終了失敗時にもfixtureを停止することの2点を指摘された。原本は保持し、両方を修正した。
修正後の`run-05/report.json`も全実動作が成功した。実行コードのSHA-256はrunner `b1f47402b2ac32f73c7083ba1e325465f05f3dd5f1519daa2a2c803b1d58a676`、fixture `8e6364ca83261711c93bc152befab6d7da8a34de6b0aeba66bf347a39b18554b`、判定module `506d40b86436e8893758a14ecd03d00b674d273e22eb406c9f292a4a57361ac5`である。
2026-12-14 JST（HIRANO-677）、公開リポジトリ化に合わせて runner の既定パス2行（Playwright と Chromium の場所）を端末のユーザー名から `$HOME` 起点へ一般化した。上の runner の SHA-256 は変更前（main e88ab1b 以前）の版のもので、`run-05` はその版で実行した。一般化後の runner の SHA-256 は `55a3e0daad9df2c23c798c401dd8d766989d0c3f86a1dd4963264e5eb06a5cde`。判定と処理は変えていない。
新しい判定・cleanup単体試験4/4はGET401、403、500、欠落、Cookie欠落、Origin相違の誤合格と、終了処理の失敗を検出した。これは故障注入の単体試験であり、実ブラウザ動作の代替ではない。旧Node専用harnessは9/9成功したが、これも今回のbrowser成功とは別の試験である。
`fault-video-01`は実ブラウザを終了した後の動画path取得失敗を注入し、意図したexit 1、`ok:false`、記録終了失敗を保存した。fixture停止は継続し、HTTPS server停止・Miniflare disposeと5990/5991の解放を確認した。これは注入した失敗を成功扱いせず保存できることの検査であり、自然障害の再現ではない。

### 元受入に残るもの

実iOS、WKWebsiteDataStore、アプリ強制終了と端末再起動、固定HTTPS開発host、第三者Cookie、自然期限、全端末失効と退園・Role変更、native bridgeと製品storage、実streamは未実施である。
実streamには本人園seedとAI acceptance/dispatchの安全なlocalMock fixtureが別途必要なため、本追加では実行しない。旧合成stream試験9件の成功を実stream成功へ読み替えない。
`productionrunnable:false`を維持する。HIRANO-383、389、393とADR-050の方式採用gateを解除せず、HIRANO-390はIn Progressを維持する。実Provider、実費、本番、公開、deploy、実メールは未実施である。

## 結論

`capacitor://localhost` のローカル画面からCloudflareの固定HTTPS hostへ直接Cookie Sessionを送る案は、現時点では採用可能と判定できない。Capacitor v8の既定local URLとHTTPS APIはcross-originであり、さらにWebKitでcross-site / third-party Cookie扱いになる可能性が高い。`SameSite=None; Secure` はcross-site送信に必要な属性だが、WebKitの第三者Cookie遮断を解除するものではない。Better Auth公式も、SafariではfrontendとAPIが別domainの場合に認証Cookieが完全に遮断され得ると説明している。

したがって、実機で次の連鎖を確認できることが最低条件である。

1. `Set-Cookie` がWKWebViewのpersistent storeへ受理される。
2. `fetch(..., { credentials: "include" })` がCookieを固定HTTPS hostへ送る。
3. アプリ強制終了・端末再起動後も、期限内Sessionだけ復元する。
4. logout、全端末失効、退園・Role変更、絶対30日、実利用なし14日をサーバーが拒否する。
5. Cookie値がWeb JavaScript、JS永続storage、URL、console、crash/analyticsへ露出しない。
6. Origin/CORS/CSRFを緩めず、streamingと切断後の最終結果取得が成立する。

一つでも成立しない場合、Cookie属性の追加だけで回避したことにせず、ADR-050の他方式またはsame-site化する構成と比較する。本資料は方式採用を決めない。

## 参照基準

- HIRANO-385ではSchema生成に使うBetter Auth `1.7.5`を採用候補としている。公式GitHub releaseはv1.7.5（commit `5468e6b`、2026-09-14公開）を示す。ただしHIRANO-385はSchema/Migrationが対象であり、runtime Session・認証APIの成立を担当または保証しない。
- Capacitorは既存manifest/lockで固定済みの`8.5.2`を基点とする。今回参照した公式文書はCapacitor v8（2026-09-22閲覧）。依存追加・root manifest/lock変更は行っていない。
- Appleの挙動はWebKit API資料とWebKit公式記事を根拠にする。ただしWKWebView内のCapacitor custom schemeに対するCookie policyの最終挙動は、対象OS・実機で観測する。
- 本プロジェクトでいうCloudflare固定hostは、HIRANO-383が用意する**開発環境**の`<worker>.<account>.workers.dev` URLを指し、本番deployを意味しない。deployごとに変わるPreview URLは使わない。Worker名やaccount subdomain変更でもhostが変わるため、設定値として固定・記録する。

## 公式一次source

全て2026-09-22に閲覧した。

| Source | この調査で使う根拠 |
|---|---|
| [Apple: WKWebsiteDataStore](https://developer.apple.com/documentation/webkit/wkwebsitedatastore) | 既定data storeはwebsite dataをdiskへ永続化し、`nonPersistent()`はmemoryのみ。Cookieは`httpCookieStore`で管理される。 |
| [Apple: WKHTTPCookieStore](https://developer.apple.com/documentation/webkit/wkhttpcookiestore) | native APIからWebView Cookieを列挙・追加・削除できる。HttpOnlyでもnative側から秘密値を扱えるため、ログ・bridge露出を別途監査する。 |
| [WebKit: Full Third-Party Cookie Blocking](https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/)（2020-03-24） | cross-site resourceのCookieは既定で全面遮断。`SameSite=None`だけで解除できるとは書かれていない。 |
| [WebKit: App-Bound Domains](https://webkit.org/blog/10882/app-bound-domains/)（2020-06-26） | `WKAppBoundDomains`有効時はnavigationと強力なAPIに制約が加わり、Cookie操作も対象になる。採用時は`localhost`とAPI hostの構成を実機確認する。 |
| [Capacitor v8: Configuration](https://capacitorjs.com/docs/config) | `server.hostname`既定は`localhost`、iOSの`server.iosScheme`既定は`capacitor`。iOS custom schemeへ`http`/`https`は指定できない。App-Bound Domains利用時はlocal hostnameも登録が必要。 |
| [Capacitor v8: CapacitorHttp](https://capacitorjs.com/docs/apis/http) | native libraryによる`fetch`/XHR patchは既定OFF。ON/OFFはtransport・Cookie store・streamingの試験条件として分離する。 |
| [Better Auth: Cookies](https://better-auth.com/docs/concepts/cookies) | production CookieはHttpOnly/Secure。Safari ITPでは別domain APIのCookieが無視され、Sessionが永続しない場合がある。reverse proxyまたはshared parent domainを解決策として説明する。 |
| [Better Auth: Options](https://better-auth.com/docs/reference/options) | `trustedOrigins`とCookie属性を設定可能。`disableCSRFCheck`はOrigin/Fetch Metadataを含むCSRF保護を無効化する危険設定。 |
| [Better Auth GitHub: v1.7.5 release](https://github.com/better-auth/better-auth/releases/tag/v1.7.5) | 今回の参照候補versionとrelease commit。 |
| [HTTPWG: Cookies / RFC6265bis draft](https://httpwg.org/http-extensions/draft-ietf-httpbis-rfc6265bis.html) | Secureはsecure channelだけ、HttpOnlyはnon-HTTP APIへのCookie露出を抑止、`__Host-`はSecure・Path=/・Domainなし、SameSite=Noneはcross-site contextを許容する属性。 |
| [WHATWG Fetch Standard](https://fetch.spec.whatwg.org/) | credentialed CORSではexact `Access-Control-Allow-Origin`と`Access-Control-Allow-Credentials: true`が必要。`*`との組合せは不可。Response bodyはReadableStream。 |
| [Cloudflare: workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) | production workers.dev hostはWorker名とaccount subdomainで決まる。business-criticalな本番にはCustom Domain/Routeを推奨。 |
| [Cloudflare Workers: Streams](https://developers.cloudflare.com/workers/runtime-apis/streams/) | WorkerはReadableStreamをbufferせず応答できる。bodyをtext化するとstreamingを維持できない。 |

## 成立条件と落とし穴

### Local originと固定host

Capacitor v8の既定値から、画面URLは`capacitor://localhost`になる。APIが`https://<fixed-host>`ならoriginは一致しない。custom schemeの「site for cookies」がWebKitでどう評価されるか、送信される`Origin`が`capacitor://localhost`、`null`、欠落のどれになるかは、採用版・対象OSの実機でpacketを秘密値なしに観測する。

サーバーは観測前に`null`、Origin欠落、wildcardを許可しない。実機で期待したOriginを送らない場合は、CSRF/Origin検査を無効化して通さず方式不成立として比較へ戻す。Better Authの`trustedOrigins`には観測済みの完全一致originだけを入れ、`advanced.disableCSRFCheck`と`disableOriginCheck`は有効化しない。

Cloudflare hostは固定文字列としてBuild・試験記録へ残す。`*.workers.dev`の広いallowlist、Preview URLの自動許可、request由来Hostの無検証採用はしない。

### Cookie

候補Session Cookieの最小条件は以下である。実際のCookie名・全Cookie一覧はBetter Auth 1.7.5統合結果から取得し、Session以外のstate/2FA等も同様に監査する。

```http
Set-Cookie: __Host-<name>=<opaque>; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=<bounded>
```

- `__Host-`を使うなら`Domain`を付けない。host-onlyにして他subdomainへ広げない。
- `HttpOnly`は`document.cookie`からの読み取りを防ぐが、XSSによる認証済み操作まで防がない。nativeの`WKHTTPCookieStore`はCookieを扱えるため、bridge、debug UI、console、crash reportへ値を渡さない。
- `Secure`はHTTPS APIへの送信条件であり、third-party Cookie遮断への対策ではない。
- `SameSite=Lax`のBetter Auth既定はcustom-scheme画面からのcross-site fetchに送信されない可能性がある。`None`へ変更してもWebKit policyで遮断され得る。
- JSのlocalStorage、IndexedDB、PreferencesへSession/refresh Cookieや長期Tokenを複製しない。Cookie値を読めたことを試験成功に使わない。
- app reinstall、website data消去、OS pressure等まで「必ず復元」と保証しない。正常な強制終了・端末再起動での復元と、消去時の再ログインを分ける。

### CORS、Origin、CSRF

credentialed fetchは`credentials: "include"`を明示する。応答は許可originを完全一致で返し、`Access-Control-Allow-Credentials: true`、`Vary: Origin`を付ける。`Access-Control-Allow-Origin: *`は使わない。preflightはmethod/headerのallowlistを検査し、拒否応答には許可originを反射しない。

state-changing requestはBetter Auth 1.7.5のOrigin/Fetch Metadata/非simple request保護を実設定で確認する。PoC harnessの`X-CSRF-Token`は防御条件を再現するfixtureであり、Better Authへ独自Token protocolを追加する提案ではない。ログインCSRF、通常操作CSRF、redirect/callback stateを別々に試す。CORSはresponse読取制御であり、CSRF防御の代替にしない。

### 永続化、失効、期限

Apple公式では`WKWebsiteDataStore.default()`はdisk永続、`nonPersistent()`はmemoryのみである。Capacitorが生成したWKWebViewの`configuration.websiteDataStore.isPersistent`を実行時に記録し、複数WebView間で別storeになっていないことを確認する。

Cookieが残っても、Sessionの正本はサーバー側である。次を即時拒否できることをAPI応答で確認する。

- logout済みSessionの再利用
- 全端末失効後の全旧Session
- 退園、園停止、Role変更後の旧認可
- 絶対30日超過
- 実利用が14日ないSession（background自動通信だけで延長しない）
- メール未確認、削除中、重要操作の再認証不足

端末Cookie削除だけ、Cookieの`Max-Age`だけを失効証跡にしない。

### Fetch streaming

まずCapacitorHttp patchが既定のOFFであることを設定とruntimeから確認し、WKWebView標準`fetch`の`response.body.getReader()`でchunk到着時刻を記録する。ON構成を評価する場合は別ケースにし、native bridgeがresponse全体をbufferしてから返していないかを測る。型にReadableStreamがあることだけを実動作の証明にしない。

Cloudflare側はReadableStreamをそのままResponse bodyへ返し、`response.text()`等で完了までbufferしない。通信切断後もrunの正本をサーバーへ残し、再接続GETが新しいProvider実行を作らず最終結果を返すことをT-STREAM-01で確認する。

## 正負試験matrix

`準備済`はNode harnessでサーバー側契約のみ確認できる項目、`実機必須`はWKWebView合格証跡が必要な項目を示す。

| ID | 条件 | 期待結果 | 状態 |
|---|---|---|---|
| C-01 | 正しいOrigin、login成功 | 必須属性付きhost-only Cookie。値はresponse body/URL/logへ出ない | 準備済・実機必須 |
| C-02 | `document.cookie`、localStorage、IndexedDB、Preferences、console/crashを検査 | Session/長期Token 0件 | 実機必須 |
| C-03 | `https://attacker.invalid`またはOrigin欠落/`null` | 403、ACAOなし、mutation 0件 | 準備済・実機必須 |
| C-04 | 正しいOriginのcredentialed preflight | exact ACAO、ACAC=true、必要method/headerだけ許可 | 準備済・実機必須 |
| C-05 | 未許可header/methodのpreflight | 403 | 準備済・実機必須 |
| C-06 | Cookieなし、CSRF値だけ | 401 | 準備済 |
| C-07 | Cookieあり、CSRF防御なし/不正 | 403、mutation 0件 | 準備済・Better Auth実装必須 |
| C-08 | login CSRF（cross-site navigate/form） | 拒否、攻撃者Sessionへの切替なし | Better Auth実装・実機必須 |
| C-09 | 強制終了→再起動、端末再起動、期限内 | 同一Sessionを再ログインなしで利用 | 実機必須、20/20対象 |
| C-10 | `nonPersistent` storeまたはwebsite data消去 | Session復元しない。通常再ログインへ遷移 | 実機必須 |
| C-11 | logout後に旧Cookieを再送 | 401、Cookie消去指示 | 準備済・実機必須 |
| C-12 | 全端末失効/退園/Role変更後に旧Cookieを再送 | 即時拒否、旧権限データ0件 | HIRANO-388と後続認可実装が必要（認可の子Issue割当は未確認） |
| C-13 | 絶対30日、実利用なし14日の境界前後 | 境界後401。background通信でidle期限延長なし | HIRANO-388統合必須 |
| C-14 | stream responseを読む | 完了前に複数chunkを観測 | 準備済・実機必須 |
| C-15 | 初期/途中/完了直前で切断 | 再接続GETで同一runの最終結果。別Session取得0件、再実行0件 | 準備済・HIRANO-373/REQ-API-02側のAPI実装（子Issue未割当）・HIRANO-389実機必須 |
| C-16 | CapacitorHttp patch ON/OFF | transport、Cookie store、chunk時刻を別記。buffering構成はT-STREAM不合格 | 実機必須 |
| C-17 | redirectが別hostへ向く | Cookie/CSRF/Originを別hostへ転送せず、安全に失敗 | Better Auth実装・実機必須 |
| C-18 | fixed host名、Worker名、Preview URLを照合 | 許可された開発環境の固定hostだけ。Preview URL 0件 | HIRANO-383統合必須 |

## 準備harness

`poc/ios-auth/cookie/`に外部依存なしのNode HTTP harnessと自己テストを置いた。

```sh
PATH=$HOME/.nvm/versions/node/v24.11.0/bin:$PATH \
  node --test poc/ios-auth/cookie/harness.test.mjs
```

検査するのはCookie header属性、exact Origin/CORS、preflight、Cookie+CSRF、logout/期限切れ、逐次NDJSON、切断後の結果取得、runのSession所有権である。Node fetchはブラウザCookie jar/CORS/WebKit policyを実装せず、テストがCookieとOriginを明示送信する。この成功をWKWebView実証として扱わない。fixtureのSession/CSRF値は合成値で、ログへ出力しない。このPoC testはrootの`pnpm test`対象外なので、上記コマンドを別途実行する。

## 実機試験チェックリスト

### 前提記録

- [ ] HIRANO-385のBetter Auth Schema/Migration commitと採用versionを記録した。
- [ ] HIRANO-386/387/388のruntime認証実装commit・Cookie全一覧・Session設定を記録した。
- [ ] HIRANO-373・REQ-API-02・ADR-052配下で実装されるstream/final-result APIのcommitを記録した（現時点で子Issue割当は未確認）。
- [ ] HIRANO-389のCapacitor app commit・Capacitor/iOS deployment target・Simulator/実機結果を記録した。
- [ ] HIRANO-383のCloudflare開発環境deploy・固定workers.dev URLの証跡を記録した。
- [ ] iPhone/iPad各端末名、OS build、app build、Debug/TestFlightを記録した。
- [ ] 開発環境の固定workers.dev hostを記録し、Preview URLや本番deployではないことを確認した。
- [ ] 合成account/園だけを使用し、秘密値を画面・log・証跡へ含めない。

### Cookie/Origin

- [ ] Safari Web InspectorのNetworkでrequest Originの**値の種類だけ**を記録した（Cookie値は保存しない）。
- [ ] server側でOrigin、Sec-Fetch-*、preflight判定結果を秘密値なしに記録した。
- [ ] login応答のSet-Cookie名と属性だけを記録し、値をmaskした。
- [ ] `WKWebsiteDataStore.isPersistent`と対象WebView/store識別情報を記録した。
- [ ] `document.cookie`と全JS永続storageにSession/長期Tokenが0件である。
- [ ] native bridge、console、Xcode log、crash/analytics、URLにTokenが0件である。

### T-AUTH-02

- [ ] login→通常再起動→復元を20回中20回成功した。
- [ ] 強制終了→復元、端末再起動→復元を条件別に記録した。
- [ ] logout後の旧Session再利用を拒否した。
- [ ] 全端末失効、退園、Role変更、メール未確認、重要操作再認証を試した。
- [ ] 絶対30日/idle14日はclock制御可能なtest環境で境界前後を試した。
- [ ] background自動通信だけでidle期限が延長されない。
- [ ] cross-site login CSRF、mutation CSRF、不正Origin/欠落/`null`を拒否した。

### T-STREAM-01

- [ ] CapacitorHttp patch OFF/ONを混ぜずに記録した。
- [ ] response header時刻、各chunk到着時刻、done時刻を記録した。
- [ ] 初期delta、途中、完了直前、完了event受信失敗、background、強制終了、30秒超切断を分けた。
- [ ] 再接続GETが同一runを返し、新しいProvider呼出/二重精算を作らない。
- [ ] 定義した回数で95%以上復元し、未完了runを成功に数えない。

## 観測テンプレート

```text
Test ID / Case ID:
関連要件ID:
実施日時（JST）:
App build / commit:
Better Auth / Capacitor / Wrangler versions:
端末 / OS build / Debug or TestFlight:
API host（秘密値なし）:
WKWebsiteDataStore.isPersistent:
CapacitorHttp patch: OFF / ON
観測Origin / Sec-Fetch-*（Cookie値なし）:
Set-Cookie名と属性（値は必ずmask）:
前提 / 操作 / 故障注入:
期待status / 実status:
stream header / chunk / done時刻:
再接続run ID（非秘密の合成IDのみ）:
JS storage / console / crash / URL漏えい件数:
旧Session不正利用 / 不正認可 / 二重実行件数:
回数 / 成功 / 失敗:
証跡参照（秘密値を含まない）:
既知問題 / 再試験:
合否 / 判定者 / 判定日:
```

## 未実施・依存

- HIRANO-385のBetter Auth 1.7.5候補Schema/Migration統合が未完了である。これはruntime Session・認証APIの完了を意味しない。
- HIRANO-386/387/388が未完了のため、実Cookie名・全Cookie属性、trustedOrigins、login/logout、Session復元・期限・失効は未検証。
- HIRANO-373・REQ-API-02・ADR-052に必要なAPI streaming/final-result実装は未統合で、現時点では担当子Issueも確認できない。Cloudflare上のchunking、切断復元、Session/tenant境界、二重実行0件は未検証。
- HIRANO-383のCloudflare開発環境deploy・固定workers.dev URL確認が未完了である。本番deployは対象外。
- HIRANO-389のCapacitor Simulator/実機確認が未完了のため、WKWebViewのOrigin、Cookie受理・永続化・再送、JS非露出、実機streamingは未検証。
- Apple実機、TestFlight、Cloudflareへのdeployは今回実施していない。T-AUTH-02、T-STREAM-01は未合格。
- Cookie方式の採否、ADR-050本体への反映は、他方式との比較と上記実機結果を受けて親担当が行う。
