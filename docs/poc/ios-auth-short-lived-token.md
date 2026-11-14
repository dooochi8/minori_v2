# iOS Keychain＋短命Token方式：調査とローカルOAuth互換実験

Issue: HIRANO-392 / REQ-AUTH-02, REQ-AUTH-04 / T-AUTH-02, T-AUTH-03

調査日: 2026-09-22 JST / ローカル互換実験追加: 2026-10-19 JST

状態: **条件付き成立候補。方式採用、実アプリ統合、実機受入は未完了**

## 2026-10-19 ローカル互換実験

固定main `17e8a17a021d08a527d5086ec4854253194e68f7`の製品Better Authは1.7.5、D1＋Drizzle、core＋Organization、Cookie Sessionである。製品の`createAuthRuntime`は変更せず、[隔離パッケージ](../../poc/ios-auth/short-lived-token/local-oauth/)だけで公式OAuth Provider 1.7.5とJWT pluginを接続した。依存の版、peer条件、MIT licenseを確認し、専用lockと24時間の公開経過制限を持つ別workspaceにした。root依存は変更していない。これは方式比較のための使い捨て計測器であり、製品用の認証サーバーではない。

Node 24.11.0の`node:sqlite`（experimental）に公式`getMigrations`の生成Schemaを適用する。専用一時directoryは0700、DBは0600。毎回合成userと資格情報を生成し、認証5997／callback5998を`127.0.0.1`のみにbindする。認証は公式HTTP handlerによるsignup→メール確認→login→session付きclient登録→同意→callback→code交換で、独自JWT発行器、手製CSRF、fake Token、製品DBは使わない。メール確認URLだけをメモリ内で受け取り実HTTP確認するため、メールの実配送は未検証である。

初回の全通し観測は23ケース／53 HTTP応答。以後の固定入力と最終観測は隔離パッケージの`RECEIPT.md`および`evidence/`を正本とする。

| 観測 | 結果 | 境界 |
|---|---|---|
| native public client＋S256 PKCE | code交換200、client secretなし、実同意・callbackのstate／issuer一致 | external user-agentやiOS callbackではない |
| PKCE／code／redirect | challenge欠落・plain・verifier欠落・誤verifier・code再使用・別path・末尾slashを拒否 | native HTTP loopbackの**portだけは公式仕様で可変**。全URI文字列完全一致と主張しない |
| JWT＋resource verifier | `EdDSA`／`at+jwt`、単一audience、read scope、TTL300秒、実JWKS署名検証 | 製品API、Session／Membership／Roleへの接続なし |
| audience／issuer／scope／署名 | 不一致／不足／改変を拒否 | Tokenを作り直した試験ではなく公式発行Tokenを使用 |
| expiry | verifier clockをexp−1秒／exp／exp＋1秒に設定して200／401／401 | サーバー全体の30日／14日試験ではない |
| refresh | scope増加拒否、縮小・rotation成功、旧Token再利用後に後継も拒否、並行2要求は200／400 | 単一process＋SQLiteの観測。D1や複数Workerの原子性は未確認 |
| revoke | 公式revoke後のrefreshを拒否 | 既発行JWTはローカル検証200のまま。即時失効を満たさない |
| Origin／CSRF | 不許可Originでclient作成403、DB件数不変 | HTTP直呼びの一経路。ブラウザー／WKWebView全般の証明ではない |
| 同一DB相関 | user／Session／client／authorization code／Refresh Token行をhashで照合 | DB／秘密鍵／Token値は公開証拠へ保存しない |
| 終了 | server停止、SQLite close、一時DB削除、両port ECONNREFUSED | hard kill／OS crash時の残留は未検証 |

実行器の初期失敗（誤ったexport名、空応答の観測処理、web種別のloopback登録、JSON redirect応答、resource link未設定、consent応答形、誤verifierの期待status、code再使用後に失効済みrefreshを使った試験順序）を`evidence/`に保全する。誤verifierの実拒否は401／`invalid_request`であり、400という当初の想定を公式実装に合わせた。code再使用時にそのcode由来のRefresh Tokenが消えるため、refresh試験は別の正規grantで行う。これらを製品の障害や初回成功に読み替えない。

### 再実行

隔離package directoryで`pnpm install --ignore-workspace --frozen-lockfile`、`pnpm test`を実行する。Node24.11.0が必要。空いていない5997／5998を流用・停止せず失敗する。`node verify.mjs`は専用実HTTP試験、既存28件の合成policy oracle、root `pnpm verify`を独立実行し、終了codeと全文logを新しい証拠directoryへ残す。再実行は新しい観測であり、過去の失敗証拠を上書きしない。

### 採用判断へ残すこと

公式libraryでローカルOAuthの往復が成立することは観測できた。Cookie／Native Bridgeとの製品比較や採用はまだ決めない。実Keychain、Capacitor／WKWebView、外部user-agent、iPhone／iPad、固定公開host、実stream、製品Session／membership／role、logout-all、重要操作再認証、絶対30日、未使用14日、共有DPoP replay store、横断認可、実配送は未実施。Issueの元受入チェックを完了にせず、ADR-050と製品authは変更しない。以下の2026-09-22調査とST試験matrixはこの未達条件を示す履歴である。ST-01〜04の一部ローカル観測を全体合格にしない。

## 結論

Keychainに長期認証情報を置き、JavaScriptへは短命Access Tokenだけをメモリ払い出しする方式は、Better AuthのBearer plugin単独では成立しない。Bearer pluginが扱う値はBetter AuthのSession Tokenであり、短命JWTへ変換する機能ではない。公式資料もCookieを使えないAPI向けに慎重な利用を求め、例ではSession Tokenを`localStorage`へ保存しているため、本件の不変条件に合わない。

Better Auth 1.7.5で調査したOAuth 2.1 Providerを使う構成は成立候補になる。native public client、Authorization Code＋S256 PKCE、`offline_access`で得るrotating Refresh Token、`resource`でaudienceを固定した短命Access Token、scope、DPoP、introspection／revocationを公式機能として持つ。HIRANO-385担当からcore＋Organizationに1.7.5を選定予定とのcheckpointを受領したが、HIRANO-385の範囲にOAuth Provider固有Schema、runtime Token契約、認証サーバー統合は含まれない。候補採用は未決定であり、これらは候補選定後の後続OAuth PoCで実測する。リポジトリのSource RegisterはBearer v1.6を基準にしているため、採用判断時に調査根拠を再照合する必要がある。

JWTをローカル検証するだけでは、全端末ログアウト、退園、Role変更を即時反映できない。自己完結JWTは発行後に内容が変わらず、Better Auth公式資料もJWT Access Tokenを個別にサーバー失効できないと明記する。したがって全業務APIは、署名・issuer・audience・期限・scopeの検証に加え、Session、利用者、現在Membership、現在Role、失効cutoffをサーバー状態から毎回評価する必要がある。これをしない構成は本件では不成立とする。

さらに`offline_access`のRefresh Tokenは、通常のSession終了だけで必ず消えるとは扱わない。Better Auth公式資料ではback-channel logout時にも`offline_access`付きRefresh Tokenを保持する挙動が説明されている。minoriの「logout-all」は、端末一覧に紐づくOAuth grant／Refresh Tokenを明示的に失効し、user cutoffを進める独立操作として検証する。

## 2026-09-22調査対象とversion境界（当時の値）

| 対象 | 調査値 | 判定 |
|---|---:|---|
| `better-auth` | npm latest 1.7.5 | HIRANO-385はcore＋Organizationのみ選定予定 |
| `@better-auth/oauth-provider` | npm latest 1.7.5 | 調査候補。本IssueとHIRANO-385では追加しない |
| Bearer plugin | Better Auth 1.6 Source Register＋現行公式文書 | Session Token transport。短命Access Token発行ではない |
| JWT plugin | 現行公式文書 | `/token`は外部service向けJWT。Sessionの代替ではない |
| OAuth 2.1 Provider | 現行1.7系公式文書 | 本方式の成熟した候補。採用版で再検証が必要 |

## 候補構成

1. iOS native層が外部user-agentでAuthorization Code flowを開始し、S256 PKCEを使う。embedded WKWebView内でcredentialを入力させない。
2. public native clientとしてclient secretを埋め込まず、Refresh Tokenはnative auth brokerだけが受け取る。
3. Refresh Tokenを`ThisDeviceOnly`系Keychain itemに保存する。要件上foregroundだけでよければ`WhenPasscodeSetThisDeviceOnly`を第一候補とし、background要件が確定した場合だけaccessibilityを再評価する。
4. native auth brokerがrefreshを行い、audienceがAPI、scopeが操作最小、最長15分のAccess TokenだけをJavaScriptメモリへ返す。Refresh Tokenはbridge return値、event、例外、ログへ出さない。
5. Access Tokenは`localStorage`、`sessionStorage`、IndexedDB、Capacitor Preferences、URL、console、analytics、crash reportへ書かない。再起動時はKeychainのRefresh Tokenから再発行する。
6. APIはBetter Authの推奨resource-server verifier相当で署名、許可algorithm、`typ=at+jwt`、issuer、単一audience、期限、scopeを検査する。
7. APIはさらにlive Sessionと現在Membershipを照合する。退園、Role変更、Session revoke、logout-all cutoffをJWT claimより優先する。
8. 重要操作は`auth_time`だけを盲信せず、サーバー側の再認証challenge完了状態を検査する。

DPoPは盗難Tokenの別端末からの再利用を狭める候補だが、WKWebView内の悪意あるJavaScriptがnative broker／HTTP機能を正規アプリ内から呼べる設計なら防げない。bridge methodと送信先allowlist、CSP、未信頼navigation拒否、remote debugging／ログ検査は別途必要である。

Better Auth公式資料ではresource clientのDPoP replay検査が既定でin-memory `jti` storeを使い、単一instanceだけで安全とされる。Workers等の複数instance／serverless構成ではdatabase-backedの共有`dpop.replayStore`を指定する。共有storeを持たない構成やsecondary-storage-only構成を採用可能と判定しない。

## 必須policy

| 項目 | 合格policy | Better Auth候補機能 | 残る実装責任 |
|---|---|---|---|
| audience | Access Tokenごとに単一API audience、APIで完全一致 | OAuth Providerの`resource`＋JWT `aud` | resource登録とAPI verifier設定 |
| scope | endpointごとの必要scope、過剰scopeを発行しない | OAuth scopes、resource server `requiredScopes` | scope設計とRoleとの積集合 |
| Access Token期限 | 最長15分、`now >= exp`で拒否 | `accessTokenExpiresIn`、`scopeExpirations` | 採用版設定とFake clock境界試験 |
| 再発行 | Refresh Token rotation、旧Token replay検知 | refresh grant、既定reuse interval 0、DPoP候補 | Keychain原子的置換、通信失敗時の回復 |
| 絶対30日 | 初回認証から30日で再ログイン | Refresh Token既定30日は近いが同義とは未確認 | server grant/session起点を固定し延長禁止 |
| 未使用14日 | eligibleな利用者操作が14日ない場合に失効 | 公式機能だけで本要件を満たす根拠なし | 自動通信を除外したserver activity台帳 |
| logout-all | 全Refresh Token／Sessionを失効し、既発行JWTも次requestから拒否 | Session revoke、OAuth revoke/introspection | user cutoffまたはlive Session照合 |
| 退園 | 対象園APIを次requestから拒否 | Organization membership操作／hooks | 全APIで現在Membership照合、stream等も停止 |
| Role変更 | 古いprivilegeを次requestから拒否 | Organization role更新／hooks | Token内Roleを正本にせず現在Role照合 |
| 重要操作 | 対象user／Sessionに紐づく完了済みchallengeが5分以内 | Better Auth session freshnessは候補 | `auth_time`だけに依存しないserver-side証跡 |
| DPoP replay | 同一proof `jti`は全instanceで1回だけ | resource client＋共有`dpop.replayStore`候補 | Workers間共有、TTL、失敗時fail-closed、正規再送 |

15分と重要操作5分はPoCの試験初期値であり、ADR-050の最終採用値ではない。

## 脅威matrix

| 脅威 | 合成試験／観測 | 期待結果 | 残存risk |
|---|---|---|---|
| Refresh TokenがJSへ露出 | bridge return、Web Storage、console、crash、analyticsを走査 | 0件 | native memory dump、侵害端末 |
| Access Token窃取 | JSから読めることを前提に期限・aud・scopeを検査 | 被害を単一API・最小scope・15分以内へ限定 | 同一runtimeのXSSは期限内に正規操作可能 |
| Token substitution | issuer、`typ`、許可algorithm、audienceを変更 | 全件拒否 | verifier設定drift |
| Refresh Token replay | refresh応答消失後に旧Tokenを再利用 | family失効または仕様どおり安全に回復 | 採用版のatomicity確認待ち |
| DPoP proof replay | 同一proofを別Worker instanceへ再送 | 全体で成功1回、以後拒否 | 共有store障害時の可用性との両立 |
| logout-all後のJWT | 発行後にuser cutoffを進める | 次requestで拒否 | live照合を省くAPIがあると破綻 |
| 退園／Role降格 | 有効JWTのままmembershipを変更 | 次requestで拒否 | SSE・file・Exportを含む横断実装待ち |
| 自動通信によるidle延長 | background時刻だけを更新 | 14日境界で拒否 | eligible activity定義待ち |
| 重要操作の再認証 | server証跡を欠落／未完了／別user／別Session／未来／期限切れへ変更 | 全件拒否 | phishing耐性のある再認証UX待ち |
| WebView XSS／bridge abuse | 未信頼scriptからbroker callを試行 | Refresh Token非取得、送信先外通信拒否 | 短命Tokenと許可操作は悪用され得る |

## 再現可能な試験matrix

### 現在実行できる合成試験

`poc/ios-auth/short-lived-token/fixtures/cases.json`は、正常系、audience、scope、期限、logout-all、Session失効、退園、Role降格、主体一致、絶対30日、未使用14日、background除外、server-side重要操作再認証、メール未確認を含む。次で依存なしに実行する。

```sh
PATH=/Users/norihitohirano/.nvm/versions/node/v24.11.0/bin:$PATH \
  node --test poc/ios-auth/short-lived-token/policy.test.mjs
```

`policy.mjs`は署名検証もToken発行もしない試験oracleである。成功しても認証方式の合格には数えない。

### 候補選定後の後続OAuth PoCで行うserver試験

HIRANO-385はcore＋OrganizationのSchema統合であり、次の開始条件ではない。OAuth Providerを候補として残す場合、固有Schema、runtime Token契約、認証サーバー／resource server統合を所有する後続PoCを別途計画する。

| ID | 手順 | 合格条件 | 現在 |
|---|---|---|---|
| ST-01 | 採用版でnative public clientを登録しS256 PKCEを実行 | secretなし、plain拒否、code再利用拒否 | 未実施 |
| ST-02 | `resource`とscopeを変えてToken発行 | `aud`完全一致、scope縮小、他audience拒否 | 未実施 |
| ST-03 | Fake clockでAccess Token期限境界を検査 | 期限直前のみ許可、境界以後拒否 | 未実施 |
| ST-04 | refreshを並行／再送／旧Token再利用 | rotationが原子的、replay時にfamily保護 | 未実施 |
| ST-05 | 30日絶対期限と14日未使用を±1秒で検査 | 自動通信で延長せず境界で拒否 | 未実施 |
| ST-06 | logout-all後に発行済みJWTを再利用 | 次requestから全API拒否 | 未実施 |
| ST-07 | 退園・Role降格中にAPI／SSE／file／Exportを継続 | 権限変更後の取得0件 | 未実施 |
| ST-08 | 重要操作で欠落／不一致／期限切れのserver-side再認証証跡を使用 | 完了済み同一user／Sessionの有効証跡なしでは0件成功 | 未実施 |
| ST-09 | 同じDPoP proofを共有storeに接続した別instanceへ再送し、正規retryは新しいproofを使用 | replay成功は全instance合計1回、共有store障害時は検査skipせず拒否 | 未実施 |

### iOS起動確認後の後続認証統合で行う実機試験

HIRANO-389はCapacitorアプリの起動・署名前提を確認するIssueであり、認証実装や20回試験の準備全体を完了させない。後続でKeychain、native broker、bridge、serverを統合してから、T-AUTH-02としてiPhoneで20回、iPad実機または明示したSimulator範囲で再起動復元とlogoutを記録する。各回でBuild、OS、network、Token漏えい走査、Keychain accessibility、background／強制終了を記録する。現時点では全件未実施である。

## 2026-09-22の実行結果（履歴）

本Issueで実行したのは合成fixtureのpolicy整合試験だけである。Node.js 24.11.0で28件中28件成功、失敗0件。実Provider呼出0件、実ユーザーcredential使用0件、費用0円。ST-01〜09とT-AUTH-02は後続PoC／認証統合が必要で未実施であり、合格数に含めない。

## 採否Gate

次をすべて満たすまでADR-050で採用しない。

- HIRANO-385のcore＋Organization結果を入力にして候補を再評価し、OAuth Providerを残す場合は後続PoCで固有Schemaとruntime契約を検証する。
- Refresh Tokenがnative層だけに存在し、JS、Web Storage、ログ、URL、解析、crash証跡への露出0件を確認する。
- 絶対30日と未使用14日を独立したserver-side期限としてFake clockで確認する。
- logout-all、退園、Role変更が既発行JWTにも次requestで効くことを全業務APIで確認する。
- 重要操作再認証と、background通信がidle期限を延長しないことを確認する。
- DPoPを選ぶ場合、複数Workerが共有replay storeを使い、instanceをまたぐ同一proof再送を拒否する。
- iPhone実機のT-AUTH-02を20/20で完了する。
- JS悪用限界と、Native HTTP Bridge候補との比較をADR-050へ記録する。

## 公式根拠

- Better Auth Bearer Token Authentication: https://better-auth.com/docs/plugins/bearer
- Better Auth JWT plugin: https://better-auth.com/docs/plugins/jwt
- Better Auth Session Management: https://better-auth.com/docs/concepts/session-management
- Better Auth OAuth 2.1 Provider: https://better-auth.com/docs/plugins/oauth-provider
- Better Auth Organization plugin: https://better-auth.com/docs/plugins/organization
- RFC 8252 OAuth 2.0 for Native Apps: https://datatracker.ietf.org/doc/html/rfc8252
- RFC 8725 JSON Web Token Best Current Practices: https://datatracker.ietf.org/doc/html/rfc8725
- RFC 9068 JWT Profile for OAuth 2.0 Access Tokens: https://datatracker.ietf.org/doc/html/rfc9068
- RFC 9700 Best Current Practice for OAuth 2.0 Security: https://datatracker.ietf.org/doc/html/rfc9700
- Apple Restricting keychain item accessibility: https://developer.apple.com/documentation/security/restricting-keychain-item-accessibility
- OWASP MASWE-0035 WebViews Loading Untrusted Content: https://mas.owasp.org/MASWE/MASVS-PLATFORM/MASWE-0035/
