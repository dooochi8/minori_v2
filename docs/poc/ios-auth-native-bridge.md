# iOS Keychain＋Native HTTP Bridge 事前調査・試験準備

- Issue: HIRANO-391
- 調査日: 2026-09-22 JST
- ローカル実通信追記: 2026-10-19 JST（下記。候補version等の9月調査は再調査していない）
- 基準: Capacitor 8.5.2、Better Auth 1.7.5（HIRANO-385担当の版選定checkpoint。HIRANO-385はcore＋Organization Schema生成統合であり、runtime認証・失効・Bearer契約の完了Issueではない）
- 判定: **方式は成立し得るが、現時点では採用・受入合格にしない**

## 結論

`CapacitorHttp`を有効化するだけでは、ADR-050の不変条件を満たさない。8.5.2のiOS実装はJSからURL・headers・`disableRedirects`を受け取り、通常は`URLSession.shared.dataTask`の完了後に全bodyをBridgeへ返す。KeychainからのToken注入、送信先allowlist、redirectの強制拒否、逐次streamingは提供しない。

長期TokenをJSへ返さないためには、Apple Security.frameworkとURLSessionを使う専用Native plugin境界が必要になる。JS公開APIにはKeychainの`get`を置かず、Native側がTokenを読み、固定送信先を検証し、認証headerを内部で付与する。レスポンスはheader allowlistだけで安全とせず、raw bodyをJSへ返さない。Native内部で認証応答を消費し、endpointごとの明示DTOへ投影できるものだけを返す。`set-auth-token`、`set-cookie`、`location`もJSへ返さない。

この構成でもXSSは解消しない。XSSはBridge経由で利用者権限の操作を呼べるため、Native側のmethod/path制限とサーバー側の本人・園・Role・対象認可、重要操作の再認証が必要である。

## 候補比較

| 候補 | Version / license / 保守状況 | Keychain実装 | JSへ返す値 | redirect / allowlist | streaming | 判定 |
|---|---|---|---|---|---|---|
| Capacitor Core `CapacitorHttp` | 8.5.2、MIT。Ionic Team管理、2026-09-11 release | なし | status、全headers、URL、完了済みbody。JSがrequest headersも渡す | `disableRedirects`の既定はfalse。URLはJS指定、送信先allowlistなし | iOSは`dataTask` completionでbodyをまとめて返す。逐次chunk APIではない | 単独では不適合。Bridge基盤としてのCapacitor plugin APIだけ利用候補 |
| Apple Security.framework＋Foundation URLSessionの専用plugin | Xcode 26.2 / iOS SDKのOS API。Apple提供 | `SecItemAdd/Update/CopyMatching/Delete`をNative内部だけで使用可能 | 公開DTOを自分で限定可能。Tokenを返さない設計が可能 | `URLSessionTaskDelegate`でredirectをNative強制拒否でき、URLComponentsで完全一致allowlistを実装可能 | `URLSessionDataDelegate`でchunk受信は可能。ただしCapacitorイベント化、順序、backpressure、切断・background復元は別実装・実機試験が必要 | **第一候補**。依存最小だがSecurity境界を自前で維持する責任あり |
| `capacitor-secure-storage-plugin` | npm 0.13.0、MIT、Capacitor >=8。npm更新2026-01-10、repo最終push 2026-08-20 | `SwiftKeychainWrapper`、`.afterFirstUnlock` | `get()`が`{ value: string }`をJSへ返す | HTTP機能なし | なし | 長期Token用途では不適合。公開API自体がJS readを許す |
| `@aparajita/capacitor-secure-storage` | 8.0.0、MIT。npm更新2026-02-10、repo最終push 2026-02-12 | `KeychainSwift`、accessibilityとsyncを選択可 | `get()` / `getItem()`が値をJSへ返す | HTTP機能なし | なし | 長期Token用途では不適合。保存部品として使ってもJS公開面を除去する改造が必要 |
| Capawesome Secure Preferences | 公式ページはiOS Keychain、最新Capacitor追随を掲げる | 既定`kSecAttrAccessibleWhenUnlocked` | `get()`が値をJSへ返す | HTTP機能なし | なし | npm registryからversion/licenseを再現取得できず候補外。長期Token非露出要件にもそのままでは不適合 |
| Ionic Identity Vault | docs version 6.0、商用subscription。Capacitor 7以上 | Keychain access controlを利用 | Vault APIでアプリ層へ値を取り出す構成 | HTTP allowlist/redirect機能ではない | なし | 有料契約判断が必要で、今回のHTTP境界を置換しないため候補外 |

第三者Secure Storage pluginを採用しない理由は「Keychainを使っていない」からではない。どの候補も汎用のJS getterを主目的とし、今回の「長期TokenをJSへ返さない」という境界と逆だからである。

## Better Auth 1.7.5との接続点

Bearer plugin 1.7.5の一次ソースでは、受信`Authorization: Bearer ...`をsession cookieへ変換し、session cookieを設定する応答では`set-auth-token` headerを公開する。さらにsign-in/emailはJSON bodyのtop-level `token`へ`session.token`を返す。get-session、list-session等もendpoint別にbody schemaを監査する必要がある。したがって、Native Bridge方式を採る場合は次の境界が必要になる。

1. ログイン・session更新を含むToken発行応答はNative transportが受ける。
2. `set-auth-token`をNative側で検証してKeychainへ保存する。
3. `set-auth-token`と`set-cookie`はJS向けresponse DTOへ含めない。
4. 認証response bodyはNative内部で消費し、top-level `token`、nested `session.token`、session一覧、未知JSON、error bodyを透過転送しない。
5. JSへ必要な値はendpoint別の明示DTOへ投影する。未対応endpoint/status/body contractはfail-closedにする。
6. 通常APIではKeychainから読んだTokenをNative内部で`Authorization`へ付与する。
7. logout・全端末失効・退園・Role変更・絶対30日／未使用14日の正本はサーバーとし、端末削除だけを失効と呼ばない。

ただし、Token取得endpoint、更新タイミング、失効応答、cookieとの併用、再認証契約は未確定である。HIRANO-385はSchemaと版の前提、HIRANO-389はiOS起動の前提であり、どちらもこのruntime契約を完了しない。本PoCは独自Token protocolを追加せず、この接続を実装していない。10月追記ではローカル専用transportだけを追加した。固定Cloudflare開発host、実API失効、製品streamingは引き続き対象外であり、依存Issueの現時点の完了状態をこの文書から推定しない。

## 2026-10-19: URLSessionローカル実通信lane

準備harnessを専用`URLSessionDataDelegate`へ結線した。これは本物のloopback socket通信だが、認証protocolとcredentialは合成であり、実Better Auth・Keychain・Capacitorには接続していない。`productionRunnable: false`。HTTPのみでTLSは未検証。OS trust、Keychain設定、Simulator、製品コードを変更しない。

`NativeHTTPTransport`はinternalで、操作enumから固定POST/path/statusを作る。任意URL/methodを受ける公開brokerではない。callerの資格情報headerは既存policyで大小文字を問わず拒否し、それ以外のcaller headerも拒否する。Native定義originはrootのみ、query/fragment/userinfoを許可しない。合成credentialはmemory-only storeで保持する。既存public policyのHTTPS完全一致host/443は維持し、HTTP127.0.0.1:5995/5996を許すconstructorとfixture操作はDEBUG限定・internalとした。

completion-handler方式は全bodyの事後検査になるため採らず、専用data delegateでchunkバイト数を数え、bodyを保持せず破棄する。Content-Length超過はheader時、未知長bodyは受信中のcap超過時にcancelする。URLSession内部のchunkサイズ・OSメモリは測定していないため、受信countの一chunk分超過を「全プロセスmemory上限」と呼ばない。絶対deadlineはtrickleによる無限延長も止める。cancel/timeout/cap/切断/正常終了は同一lock下でterminalを一度だけ決め、session無効化callback後に結果を返す。

ephemeral sessionはcookie/cache/credential storageを持たず、一般の認証challengeは拒否、server trustはOS既定検証のままとする。redirectは同originも全拒否する。Appleの[redirect delegate仕様](https://developer.apple.com/documentation/foundation/urlsessiontaskdelegate/urlsession(_:task:willperformhttpredirection:newrequest:completionhandler:))ではnilによる拒否が可能だが、background sessionは対象外なので利用しない。[data delegate仕様](https://developer.apple.com/documentation/foundation/urlsessiondatadelegate/urlsession(_:datatask:didreceive:))に対応して各chunkを数える。

HTTP200かつ厳密な`application/json`だけをstatus-only DTOへ投影し、未知status/MIMEはfail-closed。未知JSON・token入りbodyも解釈せず破棄するため、業務body contract成功とはしない。既存policyにはmetadata header allowlistがあるが、実transportでは許可headerの値にもcredential反射があり得るため、remote header値はすべて落とし、Native定数のcontent-typeのみ返す。Set-Cookie、Location、body、Foundation errorの生文字列はDTO/logへ渡さない。

### 実通信matrix

| 分類 | 実socketで確かめる条件 | 証拠 |
|---|---|---|
| 正常 | 固定POST/path、合成credential一致、token入りbody/反射headerを非公開 | `normal.json` と `server-trace.json` |
| 負例 | 資格情報なし/誤り、送信先・caller headerの送信前拒否、未知status/MIME | `negative.json`、server到達count |
| redirect | 同/別originの301/302/303/307/308、到達先0、Cookie転送0 | `negative.json` とserverのoperation/credential hash |
| 故障注入 | 巨大Content-Length、未完chunk、trickle絶対timeout、送信中/送信前cancel、server切断 | `fault.json`、受信count、session invalidation |
| 停止 | 自分のfixtureを停止、接続close、port解放。占有portは奪わず失敗 | lifecycle記録とport読取 |

`scripts/run-transport.mjs`はfixtureの開始・終了を所有し、random synthetic credentialはmemory内だけに置く。raw credential/bodyはtraceへ書かずSHA-256/サイズ/countだけを保存する。normal/negative/faultは別原本、実行log・source hash・基点/head/dirty状態も保存する。それらを書き終えたあと`evidence.mjs manifest`で`manifest.json`（各ファイルのSHA-256とsize。自身は一覧に含めない）を作り、生成失敗はrunnerの非0終了にする。通常の`swift test`ではfixture統合試験を明示skipし、専用runner経由でだけ実行する。実行手順はpackage README参照。GUI変更なしのため画面録画を実通信証拠の代用にしない。

このlaneが通っても実Keychain移行、Native plugin、製品auth契約、固定開発host/DNS/TLS、Session失効、Web Inspector/OSLog/Crash経路、iPhone/iPad、T-AUTH-02、T-STREAM-01は未受入。Issue全体をDoneにしない。

## 準備したNative境界

`poc/ios-auth/native-bridge/`に依存なしSwift packageを置いた。実アプリpluginではなく、統合前に安全条件を固定するharnessである。

- HTTPSかつhost完全一致、portは443だけを許可する。
- userinfo、fragment、look-alike host、subdomain、非標準portを拒否する。
- JS入力相当の`authorization`、`cookie`、`proxy-authorization`、`x-api-key`を拒否する。
- Native内部でのみBearer headerを付与する。
- 認証付きrequestのredirectは同一hostを含め全拒否する。
- JSへ返すresponse headerを`content-type`、`etag`、`last-modified`、`retry-after`、`x-request-id`だけに制限する。
- raw response bodyを`BridgeResponse`から除去した。現在のharnessはNative消費済みresponseの許可statusとmetadataだけを返し、未知statusを拒否する。body-bearing endpointのDTO投影は未実装であり、追加するまでbodyをJSへ返せない。
- buffered responseに上限を設ける。これはstreaming実装の代替ではない。
- log helperはmethod、host、statusだけを出し、path、query、headers、bodyを受け取らない。
- Keychain itemは`kSecAttrAccessibleWhenUnlockedThisDeviceOnly`、非synchronizableで保存し、Native内部にだけ`load()`を持つ。保存時は同期itemを含む同一identityの既存itemを削除し、強い属性で再作成する。追加失敗時は旧itemを復元せず再認証へ倒すfail-closed移行であり、弱い属性を引き継がない。

Keychain harnessはmacOS test buildとiOS 16 Simulator target向けcompileの対象だが、testは実Keychainを読み書きしない。すべて合成Tokenを使う。Simulator runtimeは起動していない。

## 2026-09-22時点の脅威と試験matrix（10月の実通信追加は上記）

| 脅威 / 要件 | 期待する防御 | preparation test | 現在の結果 | 実機・統合で必要な試験 |
|---|---|---|---|---|
| 任意送信先・似たhostへのToken送信 | HTTPS・host完全一致・443・userinfoなし | `acceptsOnlyExactHTTPSDestination` | 合成URLで実行可能 | 実URL、DNS、TLS、Proxy下で確認 |
| JSからcredential header上書き | caller credential headerを拒否、Nativeだけが注入 | `injectsNativeTokenAndRejectsCallerCredentials` | 合成Tokenで実行可能 | WebViewから全大小文字、重複headerを試す |
| redirect先への認証情報漏えい | Native delegateで全redirect拒否 | `rejectsUnsafeMethodsAndAllRedirects` | policyとして実行可能 | 301/302/303/307/308、同一host・別host、method変換をURLSessionで確認 |
| response headerからTokenがJSへ露出 | response header allowlist | `responseNeverExposesCredentialOrRedirectHeaders` | 合成headerで実行可能 | Better Auth実応答、Web Inspector、Console、Crash採取を確認 |
| response bodyからTokenがJSへ露出 | raw bodyをBridge DTOから除外、許可statusだけ投影、endpoint別DTO未実装は拒否 | `responseBodiesNeverCrossTheBridge` | top-level token、nested session.token、session一覧、error、未知JSON、textを合成試験 | sign-in/get-session/list-session等をendpoint別に監査・投影 |
| ログ漏えい | metadata-only log、raw error/request禁止 | `logMetadataOmitsQueryHeadersBodyAndToken` | 合成queryで実行可能 | OSLog、Capacitor、Cloudflare、Crash/Sentry等の全経路を検索 |
| 巨大bodyでBridge memory圧迫 | buffered response上限、file transfer/streamは別経路 | `limitsBufferedResponses` | 境界値で実行可能 | Memory graph、background、切断を実機確認 |
| Tokenの端末移行・iCloud同期 | legacy同期itemも削除し`WhenUnlockedThisDeviceOnly`、sync falseで再作成 | `keychainMigrationRecreatesItemWithRequiredAttributes` | query/attributesを合成試験。実Keychain未操作 | 再起動、locked、backup restore、再install、logout削除、移行失敗を実機確認 |
| XSSからBridge悪用 | method/path allowlist、server authorization、重要操作再認証 | method拒否のみ | path契約待ち | 悪性JSから許可操作、不許可操作、他園IDを試す |
| Session失効 | server正本、401後はNative削除・再認証 | 未実装 | 後続runtime認証PoC待ち。HIRANO-385/389だけでは完了しない | logout再利用、全端末失効、期限境界、退園・Role変更 |
| streaming | URLSession chunk受信＋Bridge event、またはdurable結果GET | 未実装 | **未実施** | T-STREAM-01の各切断点、background、強制終了、cursor再利用、最終結果復元 |

## streamingの判定

`CapacitorHttp` 8.5.2は今回必要な逐次streamingの成立証拠にならない。iOS実装は`dataTask` completionの`Data`を`buildResponse`して一度に`call.resolve`する。公開docsにもBridgeで大量dataを解析・転送すると問題になり得る旨がある。

専用pluginなら`URLSessionDataDelegate.urlSession(_:dataTask:didReceive:)`でchunkを受け取れるが、以下は未解決である。

- SSE framingをNativeとJSのどちらで行うか。
- Capacitor listener eventの順序・重複・backpressure・取消。
- app background／強制終了時の接続継続限界。
- Token失効・Role変更中に既存streamを切る方法。
- 切断後GETが新しいProvider呼出を作らず最終結果を復元するサーバー契約。

よって、短いMock chunkが動いてもT-STREAM-01合格にはしない。HIRANO-389の実アプリ基盤と、ADR-052側のdurable結果取得契約が揃ってから、08の切断pointごとに実機試験する。

## 残存riskと次のGate

1. HIRANO-385のBetter Auth 1.7.5・Schema統合結果を前提として取り込み、runtime認証・失効・Bearer契約は別の後続PoCで固定する。
2. HIRANO-383の固定Cloudflare開発hostを送信先allowlistへ反映する。
3. HIRANO-389のCapacitor iOS appへ、JS getterを持たない専用pluginを統合する。
4. JS公開method/pathを実API contractに合わせてallowlist化する。任意URL APIを最終形にしない。
5. sign-in、get-session、list-session等を監査し、必要な公開値だけのendpoint別DTOを定義する。汎用JSON/text透過responseは追加しない。
6. ローカル専用redirect delegate・status projectionの次に、Keychain storeを実アプリtransportへ結線し、Web Inspector・Console・Crash・OSLogを検査する。
7. logout、全端末失効、期限、退園、Role変更、重要操作再認証をserverと端末の両方で確認する。
8. T-AUTH-02を20/20、TokenのJS永続storage 0件で実機記録する。
9. T-STREAM-01は95%以上だけでなく、漏えい・認可迂回・新規Provider二重呼出0件を確認する。

これらが完了するまで、方式採用、実アプリ統合完了、iOS実機合格、streaming合格とは記録しない。

## 2026-09-22の再現記録

環境確認済み: Xcode 26.2（Build 17C52）、Apple Swift 6.2.3。macOS testは8件全件成功。iOS 16 Simulator target向けcompileは成功したが、SwiftPMは`using sysroot for 'MacOSX' but targeting 'iPhone'` warningを出した。実行・Simulator起動・実アプリtarget build・実機試験ではないため、HIRANO-389統合時にXcode app targetで再検証する。

```sh
cd poc/ios-auth/native-bridge
DEVELOPER_DIR=/Users/norihitohirano/Downloads/Xcode.app/Contents/Developer xcrun swift test
```

iOS target向けcompile（runtimeは起動しない）:

```sh
build_dir=$(mktemp -d /tmp/hirano391-ios-build.XXXXXX)
ios_sdk=$(DEVELOPER_DIR=/Users/norihitohirano/Downloads/Xcode.app/Contents/Developer xcrun --sdk iphonesimulator --show-sdk-path)
DEVELOPER_DIR=/Users/norihitohirano/Downloads/Xcode.app/Contents/Developer xcrun swift build \
  --scratch-path "$build_dir" \
  --triple arm64-apple-ios16.0-simulator \
  -Xswiftc -sdk -Xswiftc "$ios_sdk"
```

## 一次資料

- Capacitor 8.5.2 HTTP docs: <https://github.com/ionic-team/capacitor/blob/8.5.2/core/http.md>
- Capacitor 8.5.2 iOS request handler: <https://github.com/ionic-team/capacitor/blob/8.5.2/ios/Capacitor/Capacitor/Plugins/HttpRequestHandler.swift>
- Capacitor 8.5.2 iOS URL request / redirect delegate: <https://github.com/ionic-team/capacitor/blob/8.5.2/ios/Capacitor/Capacitor/Plugins/CapacitorUrlRequest.swift>
- Capacitor 8.5.2 release: <https://github.com/ionic-team/capacitor/releases/tag/8.5.2>
- Apple Keychain Services: <https://developer.apple.com/documentation/security/keychain-services>
- Apple Keychain items: <https://developer.apple.com/documentation/security/keychain-items>
- Apple URLSessionDataDelegate: <https://developer.apple.com/documentation/foundation/urlsessiondatadelegate>
- Better Auth 1.7.5 Bearer source: <https://github.com/better-auth/better-auth/blob/v1.7.5/packages/better-auth/src/plugins/bearer/index.ts>
- Better Auth 1.7.5 sign-in source: <https://github.com/better-auth/better-auth/blob/v1.7.5/packages/better-auth/src/api/routes/sign-in.ts>
- `capacitor-secure-storage-plugin` source: <https://github.com/martinkasa/capacitor-secure-storage-plugin>
- `@aparajita/capacitor-secure-storage` source: <https://github.com/aparajita/capacitor-secure-storage/tree/v8.0.0>
- Capawesome Secure Preferences docs: <https://capawesome.io/docs/sdks/capacitor/secure-preferences/>
- Ionic Identity Vault docs: <https://ionic.io/docs/identity-vault/>

外部sourceのversion、license、更新日は2026-09-22 JST時点のrelease、npm metadata、GitHub repository metadataで確認した。Capawesome packageは公開npm registryで404となり、version/licenseを再現確認できなかったため比較上は候補外とした。
