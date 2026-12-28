# TestFlight の外部配布（園の職員へ）

園の職員を外部テスターとして TestFlight で配り、園ベータ（G3）を始めるための準備と、TestFlight App Review（外部テスターの審査）に出す情報をまとめる（HIRANO-732）。要件は [07 リリースと移行](requirements/v0.7/07-release-migration.md) の「Apple配布の違い」と G3。Xcode での build と署名は [iOS実機・Simulator検証](ios-device-validation.md)、提出のタグは [リリースと戻し方](release.md) の `ios-*` を使う。

本番 App Store 審査への提出と、App Store の掲載情報（スクリーンショット・年齢区分・App のプライバシーの申告など）はこの文書の範囲外。掲載情報の下書きは [App Store の掲載情報の下書き](app-store-listing.md)（HIRANO-776）にある。ただし、外部審査と共通に使うサポート URL とプライバシーポリシー URL の値だけは、下の「URL とフィードバックの宛先」に置く。

## アプリに入れたもの

| 項目 | 置き場 | 内容 |
| --- | --- | --- |
| アプリアイコン | `apps/ios/ios/App/App/Assets.xcassets/AppIcon.appiconset/` | 本人が決めた花のマーク（文字なし）。白背景・透過なし・角丸なしの 1024×1024 PNG を1枚置き、各サイズは Xcode が書き出す。原本は HIRANO-732 に添付の「アプリアイコン（文字なし・1024px）」。 |
| 起動画面の画像 | `Assets.xcassets/Splash.imageset/` | Capacitor の既定のロゴを、白地の中央にマークだけ（透過版）を置いた画像に差し替えた。起動の演出は HIRANO-595 が扱う。 |
| Privacy manifest | `apps/ios/ios/App/App/PrivacyInfo.xcprivacy` | 下の「Privacy manifest の中身」。App target の Resources に入れてある。 |
| 暗号化の申告 | `Info.plist` の `ITSAppUsesNonExemptEncryption` = `false` | 通信は OS の HTTPS（TLS）だけで、独自の暗号を実装していない。これで upload のたびに輸出コンプライアンスを聞かれない。 |
| カメラと写真の説明文 | `Info.plist` の `NSCameraUsageDescription`、`NSPhotoLibraryAddUsageDescription` | 「画像を準備する」画面のファイル選択で iOS は「写真を撮る」を出し、WebView の画像の長押しメニューは「写真に保存」を出す。説明文がないとその時点でアプリが終了するので入れた。 |

`tests/ios-release-readiness.test.mjs` と `tests/ios-project-settings.test.mjs` がこれらを調べ、欠けると `pnpm verify` が失敗する。

### Privacy manifest の中身

- 追跡（ATT の tracking）はしない。追跡用のドメインもない。
- 理由の申告が要る API（Required Reason API）は、アプリの native code（`AppDelegate.swift`、`SceneDelegate.swift`）では使っていない。Capacitor 8.5.2 の `Capacitor` と `CapacitorCordova` は、それぞれ自分の Privacy manifest で「使っていない」と申告している。WebView の localStorage・IndexedDB・Cookie はこの申告の対象外。
- 集めるデータ（どれも利用者に結び付く。追跡には使わない）:

| 種類 | 何か | 目的 |
| --- | --- | --- |
| Name | 登録時の名前 | アプリの機能 |
| Email Address | ログインと確認メール | アプリの機能 |
| User ID | アカウントの ID | アプリの機能 |
| Photos or Videos | 「画像を準備する」で送る画像 | アプリの機能 |
| Other User Content | AI への入力、作った文書・画像、評価と本文の提供 | アプリの機能 |
| Product Interaction | 成果物の再利用などの利用記録（本文なし、HIRANO-630） | アプリの機能、分析 |

Better Auth が Session に記録する User-Agent（IP アドレスは HIRANO-817 から記録しない）は、Apple の種別に当たるものがなく、位置の推定にも使わないので申告していない。G4 で「App のプライバシー」を申告するときも同じ判断にする。園の申し込みの都道府県は園の所在地で、端末の位置ではない。

録音や位置情報を足すときは、manifest と `Info.plist` の説明文と試験を同じ PR で直す。App Store Connect の「App のプライバシー」の申告（G4）もこの表と食い違わないようにする。

## 提出の前提（そろうまで外部審査に出さない）

外部テスターの審査でも App Review Guidelines は見られる。次がそろってから提出する。

- アプリ内でアカウント削除を依頼できる（Guideline 5.1.1(v)、HIRANO-730。2026-12-17 時点で Done）。
- 外部 AI へ送ることの説明と同意、AI の免責表示（Guideline 5.1.2(i)、HIRANO-733）。
- 本番で実際の AI provider が文章と画像を生成する（HIRANO-610）。2026-12-28 時点の `apps/api/src/domain/ai/worker-providers.ts` では、provider（`synthetic`・`gemini`・`claude`）はどれも `development` だけで有効で、本番では生成できない。固定の文が返る状態や生成が失敗する状態で出すと、Guideline 2.1（完成度）で却下されうる。
- 利用規約とプライバシーポリシーが「仮の文書」でない（HIRANO-656）。
- 本番環境が開発環境と分かれている（HIRANO-731）。外部テスターに開発環境を使わせない。
- 職員に確認メールと招待メールが届く（HIRANO-625）。
- iOS の認証方式が本番構成で動く（HIRANO-393。`capacitor://localhost` から別オリジンの API へのログイン）。

## Build の種別

Xcode の Organizer で Archive を配るとき、**Distribute App → App Store Connect** を選んで upload する。**TestFlight Internal Only** は選ばない。内部専用で upload した build は外部テスターのグループに追加できず、外部配布には上げ直しになる。

- build 番号は upload のたびに上げる。同じ版（`MARKETING_VERSION`）の中で番号が重なると App Store Connect が受け付けない。内部配布の build と番号を共有するので、付け方は [TestFlight の内部配布](testflight-internal.md) の「Build 番号」に合わせ、`ios-<版>-<build番号>` のタグを [リリースと戻し方](release.md) の手順で打つ。
- 外部へ配る build は `Release` 構成で Archive する（Xcode の既定）。`Release` の build は `capacitor.config.json` に `server` があると失敗するので、開発環境を読む内部 build（`TestFlightInternal` 構成、[TestFlight の内部配布](testflight-internal.md)）と取り違えない。Archive の前に `pnpm ios:sync` をやり直す。
- upload の後、App Store Connect の TestFlight タブで build が「処理済み」になり、輸出コンプライアンスの質問が出ないことを確かめる。

## 外部テスターの扱い

- 園の職員は App Store Connect のユーザー（内部テスター）にしない。内部テスターにするには App Store Connect の役割を与える必要があり、外部審査を避けるために職員へ権限を与えることは要件で禁じている（07）。
- 外部テスターのグループは、内部テスターのグループが1つ以上ないと作れない（App Store Connect ヘルプ「外部テスターを招待する」）。本人だけの内部グループ（HIRANO-641、[TestFlight の内部配布](testflight-internal.md)）を先に作っておく。
- 外部テスターのグループを園ごとに作り、職員のメールアドレスで招待する。公開リンクは招待制のベータと合わないので使わない。
- 最初の build は TestFlight App Review を通る必要がある。以後の build は、App Store Connect の判断で審査なしになることも、再び審査になることもある。
- 配信する国は日本だけ（2026-12-16 本人決定）。App Store の配信国の設定は G4 の申請準備で扱う。

## アプリ内の API キーの登録と審査の決まり

2026-12-28 に、App Review Guidelines の本文と、公開の事例を調べた。minori の登録欄が Guideline 3.1.1 に当たるかは確かめられていない。**build を提出する前に、登録欄をアプリに残すかを本人が決める**（[外部ベータ前の確認](beta-readiness.md) の BR-63）。

- Guideline 3.1.1 は、機能を開くのに「license keys」などの独自の仕組みを使うことを禁じ、アプリ内課金を求めている。
- 利用者が自分の AI の API キーを入れるアプリが、この 3.1.1 で断られたという開発者の投稿がある（[Apple Developer Forums 763884](https://developer.apple.com/forums/thread/763884)、2024年9月ごろ）。検索結果の要約で読み、投稿の本文は開けていない。買い切りのアプリの例で、minori とは売り方が違う。
- Guideline 3.1.3(c) は、組織へ直接売る業務用のアプリに、別の場所で買ったものを使わせることを認めている。3.1.3 のアプリは、アプリの中で別の買い方を勧めてはいけない（米国のストアを除く）。minori が 3.1.3(c) に当たるかは、Apple に確かめていない。

設定のキーの登録欄には、事業者のキーを作る画面へのリンクがある。iPhone・iPad のアプリでは登録の欄とリンクを出さず、Web だけで登録できるようにする案がある。外したときは、審査メモの「キーを登録する画面は」の文も「キーの登録は Web だけ」に直す。

## 審査に出す情報（Test Information）

App Store Connect の TestFlight → テスト情報に入れる。下は文案で、入力と提出は本人が行う。連絡先とパスワードはここに書かず、App Store Connect にだけ入れる。

**ベータ版の説明（Beta App Description）**

> minori は保育園・幼稚園の職員向けのアプリです。保護者へのお知らせ文、製作の案内、ぬりえ・イラスト、要録の下書き、劇の台本などを、職員が入力した内容をもとに AI で作り、園の中で共有・編集します。このベータ版は招待した園の職員だけが使います。

**テストしてほしいこと（What to Test）**

> ログイン、各 AI 機能での生成と編集、園の中での共有、生成結果の評価を試してください。気付いた点は TestFlight のスクリーンショットつきフィードバックで送ってください。

**審査メモ（Review Notes）**

> このアプリは園の職員向けの招待制です。園の作成は申し込み制で、運営が承認してから使えるようになります。審査用に、合成データだけの園「審査用デモ園」と、その園の職員のアカウントを用意しました。下のサインイン情報でログインできます。二要素認証は有効にしていません。AI の生成には外部の AI サービス（<提出時に本番で使う provider 名>）を使い、送る前に画面で説明と同意を求めます。AI の料金は、園が AI サービスの事業者と直接契約して事業者に支払います。アプリの中で販売しているものはなく、開発者も代金を受け取りません。審査用の園には、動く API キーを登録してあります。キーを登録する画面は園長の設定にだけあり、お渡しする職員のアカウントには出ません。アカウントの削除は、設定から依頼できます。

provider 名は、提出する build が本番で実際に使うものだけを書く。What to Test は TestFlight アプリで外部テスター（実際の職員）にも見えるので、アカウント削除のように本番のデータを消す操作は審査メモにだけ書く。

- サインインが必要: はい。ユーザー名は審査用アカウントのメールアドレス、パスワードは App Store Connect にだけ入れる。
- 連絡先（名前・電話・メール）: 本人の連絡先を App Store Connect にだけ入れる。

**URL とフィードバックの宛先**

| 項目 | 入れるもの |
|---|---|
| フィードバックのメール（Feedback Email、TestFlight のテスト情報） | サポートのページ（`/support`）に出ている問い合わせ先と同じアドレス。この文書にはアドレスを写さない（正本は `apps/client/app/support/contact.ts`） |
| プライバシーポリシーの URL（入力欄があるとき） | `https://minori-v2.<account-subdomain>.workers.dev/legal/privacy` |
| サポート URL（App Store の版の情報、G4 の申請で必須） | `https://minori-v2.<account-subdomain>.workers.dev/support`。ログインなしで開け、問い合わせ先のメールアドレスを出す（サポート URL は実際の連絡先につながること、App Store Connect ヘルプ「Platform version information」） |

本番の固定 URL は [リリース](release.md) の表のとおり。独自ドメイン（HIRANO-625）に移ったら、この2つの URL も変える。審査を出す前に、ログアウトした状態のブラウザでサポート URL を開き、問い合わせ先が出ることを確かめる。

## 審査用のデモ環境を作る

すべて本番環境（HIRANO-731）で本人が行う。実在の園・職員・園児の情報は使わない。

審査員に渡すアカウントは owner にしない。園の最後の owner がアカウント削除を依頼すると 403 で拒否される（HIRANO-730、D-8-2）ので、審査員が削除を試したときに「できないアプリ」に見える。owner は本人が持つ別のアカウントにし、審査員には同じ園の職員（役割 `member`）のアカウントを渡す。

1. メールアドレスを2つ用意する。どちらも本人が受信でき、審査用だけに使うアドレスにする（確認メールと招待メールを開くため）。1つは園の owner 用、もう1つは審査員に渡す職員用。
2. iOS アプリ（または同じ本番環境の Web）で owner 用のアドレスを登録し、確認メールのリンクを開く。
3. 運営 CLI で、owner 用のアカウントを owner とする園「審査用デモ園」を作る。手順は [最初の園と owner を作る運営 CLI](owner-bootstrap.md) の remote D1 の節（`--remote`、`--config`、`--confirm-database`）。操作IDは控えておく。
4. owner 用のアカウントでログインし、アプリの招待で職員用のアドレスを職員（`member`）として招く。職員用のアドレスで招待を受け、登録と確認を済ませる。
5. 職員用のアカウントで二要素認証を有効にしない。審査員はコードを受け取れない。パスワードはパスワード管理に保存し、App Store Connect の審査情報にだけ入れる。リポジトリ・Linear・チャットには書かない。
6. [リリースとロールバック](release.md)の「園の API キーの登録を開く」と、本番の AI の公開（HIRANO-610）が済んでから行う。owner 用のアカウントで設定の「AIのAPIキー」を開き、本人が自分で契約した Claude と Gemini のキーを登録する（D-27-12）。審査だけに使う専用のキーにし、事業者の画面で支出の上限を決めておく。キーを登録しないと審査員は AI の機能を試せない。キーの値は、審査情報・リポジトリ・Linear・チャットに書かない。
7. 合成データで、各 AI 機能の成果物を1つずつ作っておく。名前は「さくら組」「テスト太郎」のような明らかな架空のものにする。
8. 審査用の園の AI 利用枠と、園の月の止める額が、審査で数回生成できるだけ残っていることを確かめる。
9. 審査中はパスワードを変えない。審査員が職員用のアカウントで削除を依頼したら、審査の結果が出た後に30日の取消期間の中で取り消す。取り消さないと30日後にそのアカウントは消え、次の審査では手順4から作り直す。
10. 審査が終わったら、結果を Linear の HIRANO-732 に記録する。次の審査まで使わないなら、審査用のキーを設定から削除して事業者の画面でも無効にし、職員用のパスワードを変える。

## 完了の記録

外部テスター1人以上がインストールできたら、HIRANO-732 に次を残す。端末名・UDID・メールアドレスは書かない。

- build 番号と版（例 `1.0 (3)`）、`ios-*` タグ
- 審査に出した日時と通った日時（JST）
- インストールした端末の種別（iPhone / iPad）と iOS の版

## 公式資料

- [TestFlight の概要（App Store Connect ヘルプ）](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/)
- [外部テスターを招待する](https://developer.apple.com/help/app-store-connect/test-a-beta-version/invite-external-testers/)
- [テスト情報を入力する（Feedback Email）](https://developer.apple.com/help/app-store-connect/test-a-beta-version/provide-test-information/)
- [Platform version information（Support URL）](https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information)
- [Privacy manifest files](https://developer.apple.com/documentation/bundleresources/privacy-manifest-files)
- [Complying with Encryption Export Regulations](https://developer.apple.com/documentation/security/complying-with-encryption-export-regulations)
- [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/)
