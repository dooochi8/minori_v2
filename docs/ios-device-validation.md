# iOS実機・Simulator検証

## 目的と範囲

CapacitorアプリをiPhone・iPad Simulatorへbuild、install、launchし、実機実行に必要な接続・署名条件を安全に確認する。
この手順はApp Store Connectへのupload、TestFlight配布、本番deploy、Apple Developer Programへの有料加入を行わない。TestFlightへのuploadは [TestFlight の内部配布](testflight-internal.md) にある。

対象projectは `apps/ios/ios/App/App.xcworkspace`、schemeは `App`、bundle identifierは `jp.minori.app` である。
Capacitor 8はiOS 15以上とXcode 26.0以上を要件としており、このprojectのdeployment targetもiOS 15.0である。

## 読み取り専用preflight

このMacではglobalの `xcode-select` を変更せず、コマンド単位でXcode 26.2を指定する。

```bash
export PATH=$HOME/.nvm/versions/node/v24.11.0/bin:$PATH
export DEVELOPER_DIR=$HOME/Downloads/Xcode.app/Contents/Developer
python3 scripts/ios-preflight.py
```

CocoaPodsは `LANG=en_US.UTF-8` と `LC_ALL=en_US.UTF-8` が無いと `pod install`（`pnpm ios:sync` の中でも実行される）で失敗する。

preflightは端末名、UDID、serial number、Team ID、証明書名を出力しない。
`device_run_ready` が `false` の場合は `blockers` を確認する。

| blocker | 意味 | 次の行動 |
| --- | --- | --- |
| `development_team_not_configured` | App targetに署名用Teamが設定されていない | 本人がXcodeのSigning & CapabilitiesでTeamを選ぶ |
| `codesigning_identity_unavailable` | login Keychainで有効なcode signing identityを確認できない | 本人がXcodeのAccountsを確認する。秘密鍵や2FAコードは共有しない |
| `physical_device_not_ready` | paired、接続、Developer Mode、developer servicesのいずれかが未完了 | 端末接続・ロック解除・Trust・Developer Modeを本人が確認する |

## Simulator検証

Web bundleとnative projectを同期した後、iPhoneとiPadの各Simulatorでbuild、install、launchをすべて確認する。
build成功だけでは起動成功と数えない。

```bash
export PATH=$HOME/.nvm/versions/node/v24.11.0/bin:$PATH
export DEVELOPER_DIR=$HOME/Downloads/Xcode.app/Contents/Developer
pnpm build
pnpm ios:sync

xcodebuild \
  -workspace apps/ios/ios/App/App.xcworkspace \
  -scheme App \
  -configuration Debug \
  -sdk iphonesimulator \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro,OS=26.2' \
  -derivedDataPath /tmp/minori-hirano389-derived-data \
  build CODE_SIGNING_ALLOWED=NO
```

buildした `App.app` は、各Simulatorをbootしてから `xcrun simctl install booted`、`xcrun simctl launch booted jp.minori.app` でinstall・launchする。
同時に複数のSimulatorをbootせず、対象を明示して順番に確認する。
fresh worktreeではworkspace packageの成果物が未生成のため、`pnpm ios:sync` より先に `pnpm build` が必要である。
launch直後はWebViewが白く見えることがあるため、15秒待ってから画面を確認した。

## 実機検証

### Xcodeで開く

1. リポジトリのルートで `pnpm ios:sync` を実行する（`apps/ios` で `pnpm run sync` を実行しても同じ）。Web bundleの同期と `pod install` が走る。fresh worktreeでは先に `pnpm build` を実行し、`LANG` と `LC_ALL` を `en_US.UTF-8` にしておく（「読み取り専用preflight」と「Simulator検証」の節を参照）。
2. Xcodeで `apps/ios/ios/App/App.xcworkspace` を開く。`App.xcodeproj` や、その中の `project.xcworkspace` を開くとPodsが入らず、buildに失敗する。

App targetのUser Script Sandboxing（`ENABLE_USER_SCRIPT_SANDBOXING`）は、projectファイルのDebugとReleaseで `NO` に固定してある。
CocoaPodsの `[CP]` のbuild phaseは `Pods/` 配下のスクリプトを入出力の宣言なしで実行するため（Podfileの `:disable_input_output_paths => true`）、サンドボックスが有効だと `Sandbox: ... deny` で失敗する。
target階層の値はproject階層の値より優先されるので、project全体に `YES` が入っても `NO` が効く。

Xcodeが「Update to recommended settings」を勧めても適用しない。
Xcode 27.2で適用すると、project全体の `ENABLE_USER_SCRIPT_SANDBOXING = YES`、App targetの `IPHONEOS_DEPLOYMENT_TARGET = "$(RECOMMENDED_IPHONEOS_DEPLOYMENT_TARGET)"`、`objectVersion = 54` などが入った。
適用してしまったら `git checkout -- apps/ios/ios/App/App.xcodeproj/project.pbxproj` で戻し、Teamを選び直す。
コミット済みのprojectファイルは `tests/ios-project-settings.test.mjs` が調べ、`DEVELOPMENT_TEAM`、`ENABLE_USER_SCRIPT_SANDBOXING = YES`、15.0以外のdeployment target、App targetの `NO` の欠落があれば `pnpm verify` が失敗する。作業ツリーの変更は調べないので、Teamを選んだままでも検証は通る。

### 署名と起動

Appleの手順どおり、本人が次を行う。

1. iPhoneをMacへ接続し、ロックを解除する。
2. 端末に「このコンピュータを信頼」が出た場合は本人が確認する。
3. Xcode > Settings > AccountsでApple Accountへ本人がsign inする。
4. App target > Signing & CapabilitiesでAutomatically manage signingを有効にし、本人が利用可能なTeamを選ぶ。
5. 端末でDeveloper Modeが必要と表示された場合は、設定 > プライバシーとセキュリティ > Developer Modeを有効にし、再起動後に本人が確認する。
6. preflightを再実行し、`device_run_ready: true` を確認する。

選んだTeamは `project.pbxproj` の `DEVELOPMENT_TEAM` に書き込まれる。個人のTeam IDなのでコミットせず、各自の環境でXcodeから選ぶ。

有料Apple Developer Program加入はローカル実機試験の一律の前提ではない。
個人のApple AccountによるPersonal Teamでも本人所有端末で試験できるが、App ID、端末数、provisioningの有効期間などに制限がある。
TestFlightやApp Store配布が必要になった段階で、別途membership要件を判断する。

準備完了後、実機名や端末IDをログへ転記せず、Xcodeで接続端末をrun destinationに選び、Runする。
CLIで行う場合もTeamを値でログへ出さず、Xcodeが管理するautomatic signingを使用する。
結果には次のみを記録する。

- Xcode versionとbuild version
- iOS/iPadOS version
- 端末区分（iPhoneまたはiPad。端末名・UDID・serial numberは記録しない）
- build、install、launchの個別成否
- 失敗した場合は秘密情報を除いたエラー分類

## 2026-09-22 JSTの確認結果

| 対象 | Build | Install | Launch | 備考 |
| --- | --- | --- | --- | --- |
| iPhone 17 Pro Simulator / iOS 26.2 | 成功 | 成功 | 成功 | UI表示を画像で確認 |
| iPad Pro 13-inch (M5) Simulator / iOS 26.2 | 成功 | 成功 | 成功 | UI表示を画像で確認 |
| iPhone実機 / iOS 26.2.1 | 成功（署名なしgeneric device target） | 未実施 | 未実施 | signed buildではない。paired履歴とDeveloper Mode有効を確認したが、現在は接続トンネル利用不可 |

環境はXcode 26.2（build 17C52）、CocoaPods 1.16.2、Capacitor 8.5.2。
iOS 17.5と26.2のSimulator runtimeを確認した。
globalの `xcode-select` は `/Applications/Xcode.app/Contents/Developer`（Xcode 15.4、build 15F31d）のままで、変更していない。
projectはautomatic signingだがTeam未設定。有効なcode signing identityは1件確認した。
fresh worktreeで最初の `pnpm ios:sync` は `@minori/contracts` の未生成成果物を解決できず失敗し、既存の `pnpm build` 実行後の再試行は成功した。
`generic/platform=iOS` の署名なしdevice target buildも成功した。実機向けのsigned build、install、launchは端末再接続とTeam選択後に行うため、未実施のままである。

- [iPhone Simulator起動画面](./assets/HIRANO-389-iphone-simulator.png)
- [iPad Simulator起動画面](./assets/HIRANO-389-ipad-simulator.png)

## 2026-12-09 JSTの確認結果（iPhone実機）

本人がXcodeで `App.xcworkspace` を開き、App targetでAutomatically manage signingとPersonal Teamを選び、接続したiPhoneへRunして起動できた。

| 対象 | Build | Install | Launch | 備考 |
| --- | --- | --- | --- | --- |
| iPhone実機 / iOS 27.2.1 | 成功（Personal Teamでsigned build） | 成功 | 成功 | 本人の操作と報告による |

- iOSの版は、preflightが接続中（`tunnel_state: connected`）と報告した端末の値である。
- Xcodeは27.2と推定した。本人が開いた後のprojectファイルの `LastUpgradeCheck` が `2720` だったことによる。このMacで27.2は `/Applications/Xcode.app`（build 27B52、globalの `xcode-select` の指す先）だけだが、本人がどのXcodeを開いたかは確かめていない。
- 最初は `[CP] Embed Pods Frameworks` が `Sandbox: ... deny` で失敗した。推奨設定の適用でproject全体に `YES` が入ったためで、App targetで `NO` にして解消した。
- mainのprojectファイル（設定なし）を `xcodebuild -project ... -target App -showBuildSettings` で見ると、Xcode 26.2（build 17C52）と27.2（build 27B52）のどちらでも `ENABLE_USER_SCRIPT_SANDBOXING = NO` だった。
- App targetで `NO` に固定したprojectファイル（project全体の設定なし）を、`DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer` の `xcodebuild -workspace ... -scheme App -configuration Debug -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' build CODE_SIGNING_ALLOWED=NO` でbuildし、成功した。project全体が `YES` の状態でのbuildは試していない。
- CocoaPodsは1.16.2、Capacitorは8.5.2。認証は試していない。

## Simulatorでローカルの認証を試す

iOS shellは既定で `apps/client/build/client` を同梱し、`capacitor://localhost` から読み込む。
この状態ではAPIへの相対パスの `/api` が届かず、Cookie認証もcross-originになる。
認証の挙動をSimulatorで確かめるときだけ、Capacitorの `server.url` にローカルのWebを指定して同一オリジンで読み込む。

1. APIを起動し、`AUTH_TRUSTED_ORIGIN` を下で使うWebのオリジンにする。`node scripts/verify-app.mjs launch` のAPIでよい。
2. Webは開発サーバーではなく、本番ビルドを `/api` の転送つきで配信する。開発サーバー（`react-router dev`）ではWebContentプロセスが落ちてページが読み直されるためである（後述の「確認中に分かったこと」）。`node scripts/verify-app.mjs launch` のWebを使う場合は、そのWebを止めて同じポートで次を起動する。

   ```bash
   MINORI_API_ORIGIN=<APIのオリジン> pnpm --filter @minori/client exec vite preview --host 127.0.0.1 --port <port> --strictPort
   ```

3. `MINORI_IOS_DEV_SERVER_URL=<Webのオリジン> pnpm ios:sync:dev` を実行し、Xcode上でDebugのままBuild・Runする。変数は `export` せず、コマンドの前に書く。
4. 確認が終わったら `pnpm ios:sync` を実行して `server.url` を消す。`pnpm ios:sync` は `MINORI_IOS_DEV_SERVER_URL` を空にしてから `cap sync` するので、変数が残っていても `server.url` は入らない。

`pnpm ios:sync:dev` は `MINORI_IOS_DEV_SERVER_URL` が無いとビルド前に止まる。値は `http://localhost`、`http://127.0.0.1`、`http://[::1]` のオリジンだけを受け付ける。
パス、クエリ、利用者情報、ほかのホスト、https を渡すと `cap sync` の前に失敗する。
`http://localhost` などのループバックはATSの例外なしで読み込めた。Info.plistにATSの例外（`NSAllowsArbitraryLoads` など）を加えない。
App targetのbuild phase「Check server for configuration」は、Release構成のbuildで `capacitor.config.json` に `server` があると失敗させる。Debugのbuildは止めない。開発環境の固定URLを読むTestFlight用の `TestFlightInternal` 構成は [TestFlight の内部配布](testflight-internal.md) にある。

### 2026-12-07 JSTの確認結果

iPhone 17 Pro Simulator / iOS 26.2、Xcode 26.2、Capacitor 8.5.2で、`node scripts/verify-app.mjs launch` のAPIと、同じポートで `vite preview` に差し替えたWeb（`http://localhost:15173`）を使った。

| 確認 | 結果 | 根拠 |
| --- | --- | --- |
| Origin | 直接は記録していない。ページの読み込み元は `http://localhost:15173` で、ログインはOriginが無いか、リクエストのオリジンとも `AUTH_TRUSTED_ORIGIN` とも違うと403を返す（`apps/api/src/index.ts` の `hasSameOrigin`）。200だったので、`http://localhost:15173` が送られたと判断した | APIのtraceにリクエストヘッダーは残らない |
| ログイン | 成功。ホームを表示した | `POST /api/auth/sign-in/email` が200。D1の `session` に行が増えた |
| Cookie | `better-auth.session_token`、domain `localhost`、path `/`、HttpOnly、Secureなし、30日後に失効 | アプリのデータ領域の `Cookies.binarycookies` を値を読まずに属性だけ解析した |
| 強制終了後の再起動 | Sessionが復元され、ログインせずにホームを表示した | `simctl terminate` のあとに `simctl launch` |
| ログアウト | 「ログアウトしました。」を表示し、再起動後もログイン前の画面になった | `POST /api/auth/sign-out` が200、続く `GET /api/auth/get-session` が401。`Cookies.binarycookies` が消え、D1の該当Sessionも消えた |
| ストリーミング応答 | 未確認 | AI Appの生成が準備中で、ストリーミングする経路がまだない |

HIRANO-658 以降、ログアウト後の `GET /api/auth/get-session` は401ではなく200 `{"status":"signed_out"}`を返す。上の表は変更前の記録である。

確認中に分かったこと:

- `localhost` は先にIPv6の `::1` へ解決される。Webが `127.0.0.1` だけで待ち受けていると、最初の表示まで数十秒かかる。`::1` でも待ち受けるか、`http://127.0.0.1:<port>` を使う。どちらのオリジンにしても `AUTH_TRUSTED_ORIGIN` を合わせる。
- `react-router dev`（開発ビルド）を読むと、WebKitのWebContentプロセスが `performance.measure` の中で1〜3分ごとに落ち、Capacitorがページを読み直す。入力中のフォームも消える。`vite preview` で本番ビルドを配信すると起きなかった。
- ヘッダーがステータスバーとDynamic Islandに重なる（HIRANO-615）。アイコンと起動画面はCapacitorの既定のままである（この確認の時点。HIRANO-732 で minori のマークに差し替えた。[TestFlight の外部配布](testflight-external.md)）。

### 残る確認

- 本番構成（`capacitor://localhost` から別オリジンのAPI）の認証は、Cookieではなく次の「Native HTTP Bridgeでログインする」で確かめる（HIRANO-769）。
- 実機での認証の確認。

## Native HTTP Bridgeでログインする（HIRANO-769）

同梱のWeb（`capacitor://localhost`）から、操作表（`packages/contracts/src/native-bridge.ts`）にあるAPIだけを、プラグイン `MinoriNativeHttp`（`apps/ios/native-bridge`）が URLSession で送る。Session tokenはKeychainにだけ置き、JSには返らない。設計と残存リスクは ADR-050 の「アプリへの組み込み」。`server.url` は使わないので、`pnpm ios:sync:dev` ではなく `pnpm ios:sync` を使う。

### 手順（Mac）

1. APIを起動し、利用者を作る。`pnpm typecheck`（新しい作業フォルダで dist を作る）と `node scripts/verify-app.mjs launch --synthetic` のあと `node scripts/verify-app.mjs seed-user --verified --garden 検証ひまわり園 --role owner`。APIのオリジン（例 `http://127.0.0.1:18787`）を控える。
2. `pnpm ios:sync` のあと `cd apps/ios/ios/App && pod install` を実行し、変わった `Podfile.lock` をコミットする（`MinoriNativeBridge` が加わる）。
3. 判定の単体試験：`cd apps/ios/native-bridge && xcrun swift test`。
4. Debug構成でSimulator向けにbuildする。APIのオリジンはbuild設定で渡す（Info.plistの `MinoriApiOrigin` が `$(MINORI_API_ORIGIN)` を読む）。Debugだけ `http://127.0.0.1`・`http://localhost` を受け付ける。

   ```bash
   xcodebuild -workspace apps/ios/ios/App/App.xcworkspace -scheme App -configuration Debug \
     -sdk iphonesimulator -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
     MINORI_API_ORIGIN=http://127.0.0.1:18787 build
   ```

5. Simulatorで起動し、ログイン → ホームの園の表示 → メール文案の生成（テキストAIの1回の実行と結果の取得） → ログアウト の順に操作する。
6. 確かめること。
   - Safariの Web Inspector で、JSから見える応答に `set-auth-token`・`set-cookie`・`token` が無いこと（`localStorage`・`document.cookie` も空）。
   - `log stream --predicate 'subsystem == "<bundle id>" AND category == "native-bridge"'` の行が操作名・結果・状態コードだけで、トークンや本文を含まないこと。
   - 下書きの読み込み・保存など表にない呼び出しで画面が壊れないこと（表にない呼び出しは Native を呼ぶ前に止まる）。
   - ログアウト後に再起動するとログイン前の画面になり、API側の `session` の行が消えていること。
   - 強制終了して再起動すると、ログインせずにホームを表示すること（Keychainからの復元）。
7. Release構成のbuildが `MINORI_API_ORIGIN` 未設定と `http://` で止まり、`https://<host>` で通ること（build phase「Check server for configuration」）。

本番構成の確認はRelease構成で `MINORI_API_ORIGIN=https://<APIのホスト>` を渡す。ATSの例外は加えない。

### 確認結果

| 確認 | 結果 |
| --- | --- |
| Webの画面の通信を操作表とBearerだけで通す（drive `ios-native-bridge`、合成モード） | 2026-12-18 JST 成功。ログイン → ホーム → メール文案の生成と下書きの保存 → ログアウトで、Nativeの経路で通した操作は11種、表にない呼び出しは0件、応答の検査の違反は0件。ログアウト後の古いTokenは `signed_out` |
| `xcrun swift test` | 2026-12-30 JST 成功（Mac、20件、失敗0。7120af32） |
| Simulatorでログイン → 園 → テキストAI → ログアウト | 2026-12-30 JST 成功（iPhone 17 Pro Simulator、Debug。7120af32）。件名の編集の保存（`drafts.update` 200）、版の保存、強制終了後の再起動でログインと編集が残る、版1への復元（`drafts.restore` 200）、ログアウトでサーバーの Session が0件。初回（d64ac516）は編集の保存が操作表になく失敗し、7120af32 で直した。開き直した後に下書きへ戻る入口（AI結果の一覧）は iOS では使えない（HIRANO-915）。`drafts.get` はアプリ上では呼ばれなかった |
| JS・ログにトークンが出ない | 2026-12-30 JST 成功。JSへの応答、log stream（native-bridge の103行）、標準出力、アプリの保存領域210ファイルに Token は0件。Debug の標準出力には Capacitor が応答の先頭256文字（下書きの本文・メールアドレス）を出す（下の残存リスク） |
| Releaseのbuildが http のオリジンで止まる | 2026-12-30 JST 成功（d5dabad2。未設定と `http://` で停止、`https://` で通過。以後 apps/ios の build 設定は不変） |

## 公式資料

- [Capacitor iOS Documentation](https://capacitorjs.com/docs/ios)
- [Running your app on simulated or physical devices](https://developer.apple.com/documentation/xcode/running-your-app-on-simulated-or-physical-devices)
- [Enabling Developer Mode on a device](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device)
- [Choosing a Membership](https://developer.apple.com/support/compare-memberships/)
