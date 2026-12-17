# TestFlight の内部配布（本人の iPhone へ）

Xcode から直接入れる代わりに、TestFlight から minori の iOS アプリを入れて更新できるようにする手順（HIRANO-641、G2 の内部 TestFlight、Test ID T-RELEASE-01）。要件は [07 リリースと移行](requirements/v0.7/07-release-migration.md) の「Apple配布の違い」。Xcode で開く手順と署名の基本は [iOS実機・Simulator検証](ios-device-validation.md)、提出のタグは [リリースと戻し方](release.md) の `ios-*`、園の職員への配布は [TestFlight の外部配布](testflight-external.md) にある。

App Store Connect と Xcode の操作は、Apple Developer Program に加入した本人が行う。CI からの自動 upload はしない。本番 App Store 審査には出さない。

## 内部 build が開発環境を読む仕組み

アプリは通常、Web の画面（`apps/client/build/client`）を中に持ち、`capacitor://localhost` から開く。この形では API へ相対パスの `/api` が届かず、ログインできない。正式な通信方式（Keychain＋Native HTTP Bridge、[ADR-050](requirements/v0.7/02-architecture-decisions/ADR-050-ios-auth.md)）はまだ作っていない。

そこで内部配布の build だけは、Capacitor の `server.url` に開発環境の固定 URL（`https://minori-v2-dev.<account-subdomain>.workers.dev`）を入れ、開発環境の Web をそのまま読む。画面と API が同じオリジンになるので、Web と同じ Cookie のログインが使える。

- `pnpm ios:sync:testflight` は `MINORI_IOS_TESTFLIGHT_SERVER_URL` が無いと build の前に止まる。値は `https://minori-v2-dev.<1つのラベル>.workers.dev` のオリジンだけを受け付け、http、ポート、パス、クエリ、利用者情報、ほかのホストは `cap sync` の前に失敗する（`apps/ios/capacitor.config.ts`）。
- 開発環境を読む build は、Release を写した専用の build 構成 `TestFlightInternal` で作る。設定は Release と同じで、`tests/ios-project-settings.test.mjs` が一致を調べる。
- App target の build phase「Check server for configuration」（`apps/ios/scripts/check-build-server.py`、macOS の `/usr/bin/python3` で動く）は、構成ごとに `capacitor.config.json` を調べる。
  - `Release`: `server` があれば失敗する。職員へ配る build や App Store 向けの build は、開発環境もローカルの開発サーバーも読めない。
  - `TestFlightInternal`: `server` が `{"url": <開発環境の固定 URL>}` ちょうどでなければ失敗する（ほかの項目が足された場合や、画面を中に持つ形を含む）。
  - どちらも `capacitor.config.json` が無ければ失敗する。`Debug` は止めない。
- 試験は `tests/ios-dev-server.test.mjs`。

この build は開発環境の画面を読むので、通信できないと開かない。Capacitor は `server.url` のページにも native の bridge を渡すので、開発環境で XSS や誤った deploy があると bridge に届く。今入っている plugin は Capacitor の core だけだが、plugin を足すときはこの内部 build から何が呼べるようになるかを同じ PR で確かめる。ADR-050 のとおり `server.url` は本番の方式にしない。職員へ配る build（[TestFlight の外部配布](testflight-external.md)）は、本番環境（HIRANO-731）と正式な通信方式ができてから、`pnpm ios:sync` の形で作る。開発環境を読む build を外部テスターへ回さないため、upload では **TestFlight Internal Only** も選ぶ（下の「Build の種別」）。

## 初回だけの準備

1. [Certificates, Identifiers & Profiles](https://developer.apple.com/account/resources/identifiers/list) で Bundle ID `jp.minori.app` の App ID があるか見る。無ければ、Xcode の App target > Signing & Capabilities で Automatically manage signing を有効にし、加入した Team を選ぶと Xcode が登録する。選んだ Team は `project.pbxproj` の `DEVELOPMENT_TEAM` に入るが、コミットしない（[iOS実機・Simulator検証](ios-device-validation.md)）。
2. [App Store Connect](https://appstoreconnect.apple.com/apps) の「アプリ」で「＋」→「新規 App」を選び、次で作る。
   - プラットフォーム: iOS
   - 名前: minori（App Store で他のアプリが使っている名前は登録できない。そのときは本人が決め、ここに追記する）
   - 主言語: 日本語
   - バンドル ID: `jp.minori.app`（2026-12-16 本人確定）
   - SKU: 外に出ない社内の識別子。例 `minori-ios`
   - ユーザーアクセス: アクセス制限なし
3. 作った App の TestFlight タブ →「内部テスト」の「＋」で、本人だけのグループ（例「開発者」）を作り、本人の Apple Account（App Store Connect のユーザー）を入れる。外部テスターのグループは内部グループが1つ以上ないと作れないので、このグループは外部配布の前提にもなる。
4. iPhone に App Store から TestFlight アプリを入れ、テスターにした Apple Account でサインインしておく。

## Build を作って upload する

Mac のリポジトリのルートで行う。前提（Node 24、pnpm、Xcode、CocoaPods の `LANG`・`LC_ALL`）は [iOS実機・Simulator検証](ios-device-validation.md) と同じ。

1. main を最新にし、作業ツリーに変更が無いことを確かめる（`git status`）。Team の選択による `project.pbxproj` の差分だけは残ってよい。
2. 開発環境が最新の main で deploy 済みかを確かめる。この build は開発環境の Web をそのまま読むので、アプリの画面は deploy 済みの版になる（deploy は [Cloudflare開発環境](cloudflare-development.md)）。
3. 開発環境の固定 URL を指定して同期する。変数は `export` せず、コマンドの前に書く。

   ```bash
   pnpm build
   MINORI_IOS_TESTFLIGHT_SERVER_URL=https://minori-v2-dev.<account-subdomain>.workers.dev pnpm ios:sync:testflight
   ```

   `pnpm build` は fresh worktree で `@minori/contracts` などの成果物を作るために要る（[iOS実機・Simulator検証](ios-device-validation.md)）。この build では同梱の Web は使われない。

4. Xcode で `apps/ios/ios/App/App.xcworkspace` を開き、App target > Signing & Capabilities で Team が選ばれていることを確かめる（初回だけの準備の1）。`cap sync` の `pod install` が `project.pbxproj` を書き換えたら（Team 以外の差分）、止めて HIRANO-641 に記録する。
5. `TestFlightInternal` 構成で Archive を作る。build 番号（下の「Build 番号」）はコマンドで渡し、project ファイルは変えない。

   ```bash
   BUILD_NUMBER=<この upload の build 番号>
   xcodebuild archive \
     -workspace apps/ios/ios/App/App.xcworkspace \
     -scheme App \
     -configuration TestFlightInternal \
     -destination 'generic/platform=iOS' \
     -archivePath "$HOME/Library/Developer/Xcode/Archives/minori-internal-$BUILD_NUMBER.xcarchive" \
     -allowProvisioningUpdates \
     CURRENT_PROJECT_VERSION="$BUILD_NUMBER"
   ```

   Team ID はコマンドに書かない（Xcode で選んだ Team が使われる）。出力を Linear やチャットへ貼るときは「秘密を入れない」の節に従う。
   Xcode の画面で作るときは、Product > Scheme > Edit Scheme の Archive で Build Configuration を `TestFlightInternal` にし、App target の Build に番号を入れてから Product > Archive を選ぶ。Build の番号は作業ツリーだけの変更で、手順10で戻す。スキームの変更は各自の Xcode の設定でコミットされないが、職員向けの Archive の前に Release へ戻す。戻し忘れると、`pnpm ios:sync` の後の Archive は build phase で失敗する。
6. Xcode の Window > Organizer に Archive が出る（出なければ `.xcarchive` をダブルクリックする）。Archive を選んで **Distribute App** を押し、**TestFlight Internal Only** を選んで upload する。
7. App Store Connect の TestFlight タブで build が「処理中」から使える状態になるのを待つ（数分から数十分）。`ITSAppUsesNonExemptEncryption` = `false` を `Info.plist` に入れてあるので、輸出コンプライアンスの質問は出ない見込み。出たら止め、HIRANO-641 に記録する。
8. build を内部グループへ追加する。グループで自動配信を有効にしていれば、処理済みの build は自動で入る。
9. upload した build の HEAD に `ios-<版>-<build番号>` の注釈付きタグを打って push する（[リリースと戻し方](release.md)）。この build の画面は開発環境に deploy 済みの Web なので、メッセージに内部配布であることと、そのときの開発環境の Web の版（`web-*` タグか Cloudflare の version-id）と記録先を書く。例 `git tag -a ios-1.0-2 -m "TestFlight 内部配布（TestFlightInternal、Web: <version-id>、記録: HIRANO-641）" HEAD`。
10. 作業ツリーを戻す。`pnpm ios:sync` で `server` を消し、Team と build 番号の差分は `git checkout -- apps/ios/ios/App/App.xcodeproj/project.pbxproj` で戻す。

### Build の種別

| 種別 | 使う場面 | 外部テスター |
| --- | --- | --- |
| TestFlight Internal Only | `TestFlightInternal` 構成の内部 build（この文書） | 追加できない。App Store にも出せない |
| App Store Connect | `Release` 構成で職員へ配る build（[TestFlight の外部配布](testflight-external.md)） | 追加できる |

内部専用で上げた build は、後から外部グループへ回せない。開発環境を読めるのは `TestFlightInternal` 構成だけで、さらに回せない種別で上げて二重に誤配布を防ぐ。

### Build 番号

同じ版（`MARKETING_VERSION`、今は `1.0`）の中で、upload する build 番号は内部・外部を通して重ならないようにする。重なると App Store Connect が受け付けない。

- 番号は、App Store Connect の TestFlight タブにある最大の build 番号に1を足した値にする。最初は `1`。
- 手順5でコマンドに渡し（画面で作るときは App target の Build に作業ツリーだけで入れ）、コミットしない。リポジトリの `CURRENT_PROJECT_VERSION` は `1` のままで、upload した build 番号の正本は App Store Connect と `ios-*` タグ（タグ名とタグが指すコミット）にする。同じ build を作り直すときは、タグのコミットを checkout して同じ番号を入れる。
- Organizer の Distribute App で「Manage Version and Build Number」の選択が出たら外す。Xcode に番号を変えさせると、タグの番号と upload した番号がずれる。

## インストールと更新を確かめる

1. 最初の build を上の手順で upload し、iPhone の TestFlight アプリから「インストール」する。
2. ログインし、ホームが出ることを確かめる。開発環境のアカウントを使う。
3. 手順をもう一度行って次の build を upload する（build 番号だけ上がっていればよい）。
4. TestFlight アプリで「アップデート」が出て、更新後もアプリが開き、ログインが保たれていることを確かめる。

## 完了の記録

HIRANO-641 に次を残す。端末名・UDID・メールアドレス・Team ID・証明書名は書かない。

| 項目 | 例 |
| --- | --- |
| 版と build 番号、タグ | `1.0 (2)`、`ios-1.0-2` |
| upload した日時と、TestFlight で使えるようになった日時（JST） | 2026-12-18 10:05 / 10:21 |
| インストール・更新の日時（JST）と成否 | 10:30 インストール成功、11:40 `1.0 (3)` へ更新成功 |
| 端末の種別と iOS の版 | iPhone、iOS 27.2.1 |
| ログイン | 成功／失敗（失敗なら、秘密を除いた画面の文言） |

## 秘密を入れない

- 署名は Xcode の自動管理に任せ、証明書・秘密鍵・provisioning profile・App Store Connect API キーをリポジトリに置かない。`.p12`、`.p8`、`.mobileprovision`、`.cer` をコミットしない。
- `DEVELOPMENT_TEAM` はコミットしない。`tests/ios-project-settings.test.mjs` がコミット済みの project ファイルを調べ、入っていれば `pnpm verify` が失敗する。
- 開発環境の固定 URL は秘密ではないが、URL を伏せることを守りの前提にしない（[Cloudflare開発環境](cloudflare-development.md)）。リポジトリにはアカウントのサブドメインを書かず、コマンドの引数で渡す。
- Organizer や `xcodebuild` のログを Linear やチャットへ貼るときは、Team ID・証明書名・端末名を消してから貼る。

## 公式資料

- [TestFlight の概要（App Store Connect ヘルプ）](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/)
- [内部テスターを追加する](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers)
- [新しい App を追加する](https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app)
- [Distributing your app for beta testing and releases](https://developer.apple.com/documentation/xcode/distributing-your-app-for-beta-testing-and-releases)
- [Capacitor の設定（server.url）](https://capacitorjs.com/docs/config)
