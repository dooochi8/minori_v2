# iOS Keychain＋短命Token方式：成立性調査と試験準備

Issue: HIRANO-392 / REQ-AUTH-02, REQ-AUTH-04 / T-AUTH-02, T-AUTH-03

調査日: 2026-09-22 JST

状態: **条件付き成立候補。方式採用、実アプリ統合、実機受入は未完了**

## 結論

Keychainに長期認証情報を置き、JavaScriptへは短命Access Tokenだけをメモリ払い出しする方式は、Better AuthのBearer plugin単独では成立しない。Bearer pluginが扱う値はBetter AuthのSession Tokenであり、短命JWTへ変換する機能ではない。公式資料もCookieを使えないAPI向けに慎重な利用を求め、例ではSession Tokenを`localStorage`へ保存しているため、本件の不変条件に合わない。

Better Auth 1.7.5で調査したOAuth 2.1 Providerを使う構成は成立候補になる。native public client、Authorization Code＋S256 PKCE、`offline_access`で得るrotating Refresh Token、`resource`でaudienceを固定した短命Access Token、scope、DPoP、introspection／revocationを公式機能として持つ。HIRANO-385担当から1.7.5選定予定のcheckpointを受領したが、Schema統合と検証完了までは利用可能と確定しない。リポジトリのSource RegisterはBearer v1.6を基準にしているため、統合時に1.7.5の根拠へ更新する必要がある。

JWTをローカル検証するだけでは、全端末ログアウト、退園、Role変更を即時反映できない。自己完結JWTは発行後に内容が変わらず、Better Auth公式資料もJWT Access Tokenを個別にサーバー失効できないと明記する。したがって全業務APIは、署名・issuer・audience・期限・scopeの検証に加え、Session、利用者、現在Membership、現在Role、失効cutoffをサーバー状態から毎回評価する必要がある。これをしない構成は本件では不成立とする。

さらに`offline_access`のRefresh Tokenは、通常のSession終了だけで必ず消えるとは扱わない。Better Auth公式資料ではback-channel logout時にも`offline_access`付きRefresh Tokenを保持する挙動が説明されている。minoriの「logout-all」は、端末一覧に紐づくOAuth grant／Refresh Tokenを明示的に失効し、user cutoffを進める独立操作として検証する。

## 調査対象とversion境界

| 対象 | 調査値 | 判定 |
|---|---:|---|
| `better-auth` | npm latest 1.7.5 | HIRANO-385で選定予定、統合検証待ち |
| `@better-auth/oauth-provider` | npm latest 1.7.5 | 同版候補。本Issueでは追加しない |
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
| 重要操作 | 5分以内を初期仮値に再認証 | Better Auth session freshnessは候補 | 操作別challengeとserver-side証跡 |

15分と重要操作5分はPoCの試験初期値であり、ADR-050の最終採用値ではない。

## 脅威matrix

| 脅威 | 合成試験／観測 | 期待結果 | 残存risk |
|---|---|---|---|
| Refresh TokenがJSへ露出 | bridge return、Web Storage、console、crash、analyticsを走査 | 0件 | native memory dump、侵害端末 |
| Access Token窃取 | JSから読めることを前提に期限・aud・scopeを検査 | 被害を単一API・最小scope・15分以内へ限定 | 同一runtimeのXSSは期限内に正規操作可能 |
| Token substitution | issuer、`typ`、許可algorithm、audienceを変更 | 全件拒否 | verifier設定drift |
| Refresh Token replay | refresh応答消失後に旧Tokenを再利用 | family失効または仕様どおり安全に回復 | 採用版のatomicity確認待ち |
| logout-all後のJWT | 発行後にuser cutoffを進める | 次requestで拒否 | live照合を省くAPIがあると破綻 |
| 退園／Role降格 | 有効JWTのままmembershipを変更 | 次requestで拒否 | SSE・file・Exportを含む横断実装待ち |
| 自動通信によるidle延長 | background時刻だけを更新 | 14日境界で拒否 | eligible activity定義待ち |
| 重要操作の古いlogin | `auth_time`を5分超へ変更 | 再認証要求 | phishing耐性のある再認証UX待ち |
| WebView XSS／bridge abuse | 未信頼scriptからbroker callを試行 | Refresh Token非取得、送信先外通信拒否 | 短命Tokenと許可操作は悪用され得る |

## 再現可能な試験matrix

### 現在実行できる合成試験

`poc/ios-auth/short-lived-token/fixtures/cases.json`は、正常系、audience、scope、期限、logout-all、Session失効、退園、Role降格、絶対30日、未使用14日、background除外、重要操作再認証、メール未確認を含む。次で依存なしに実行する。

```sh
PATH=/Users/norihitohirano/.nvm/versions/node/v24.11.0/bin:$PATH \
  node --test poc/ios-auth/short-lived-token/policy.test.mjs
```

`policy.mjs`は署名検証もToken発行もしない試験oracleである。成功しても認証方式の合格には数えない。

### HIRANO-385統合後に行うserver試験

| ID | 手順 | 合格条件 | 現在 |
|---|---|---|---|
| ST-01 | 採用版でnative public clientを登録しS256 PKCEを実行 | secretなし、plain拒否、code再利用拒否 | 未実施 |
| ST-02 | `resource`とscopeを変えてToken発行 | `aud`完全一致、scope縮小、他audience拒否 | 未実施 |
| ST-03 | Fake clockでAccess Token期限境界を検査 | 期限直前のみ許可、境界以後拒否 | 未実施 |
| ST-04 | refreshを並行／再送／旧Token再利用 | rotationが原子的、replay時にfamily保護 | 未実施 |
| ST-05 | 30日絶対期限と14日未使用を±1秒で検査 | 自動通信で延長せず境界で拒否 | 未実施 |
| ST-06 | logout-all後に発行済みJWTを再利用 | 次requestから全API拒否 | 未実施 |
| ST-07 | 退園・Role降格中にAPI／SSE／file／Exportを継続 | 権限変更後の取得0件 | 未実施 |
| ST-08 | 重要操作で古い認証状態を使用 | 再認証なしでは0件成功 | 未実施 |

### HIRANO-389統合後に行うiOS試験

T-AUTH-02としてiPhoneで20回、iPad実機または明示したSimulator範囲で再起動復元とlogoutを記録する。各回でBuild、OS、network、Token漏えい走査、Keychain accessibility、background／強制終了を記録する。実機未接続、署名未確認、アプリ未統合の現時点では全件未実施である。

## 実行結果

本Issueで実行したのは合成fixtureのpolicy整合試験だけである。Node.js 24.11.0で18件中18件成功、失敗0件。実Provider呼出0件、実ユーザーcredential使用0件、費用0円。HIRANO-385/389を待つST-01〜08とT-AUTH-02は未実施であり、合格数に含めない。

## 採否Gate

次をすべて満たすまでADR-050で採用しない。

- HIRANO-385がBetter Auth／OAuth Providerの同一採用版とSchemaを確定する。
- Refresh Tokenがnative層だけに存在し、JS、Web Storage、ログ、URL、解析、crash証跡への露出0件を確認する。
- 絶対30日と未使用14日を独立したserver-side期限としてFake clockで確認する。
- logout-all、退園、Role変更が既発行JWTにも次requestで効くことを全業務APIで確認する。
- 重要操作再認証と、background通信がidle期限を延長しないことを確認する。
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
