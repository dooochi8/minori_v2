# ADR-050：iOS認証・リンク復帰

状態：**暫定採用（Keychain＋Native HTTP Bridge）・アプリへ組み込み済み（HIRANO-769）・Simulator／実機未検証**。3方式の同一条件による実機比較は未了で、本採用ではない。関連：Q62、Q63、Q57、Q60、Q79、Q80。

## 比較する方式

| 候補 | 検証点 |
|---|---|
| WKWebViewのCookie Session | HttpOnly／Secure、Origin／SameSite、CSRF、再起動、強制失効、fetch streaming |
| Keychain＋Native HTTP Bridge | 永続TokenをJSへ返さない、送信先allowlist、ストリーミング、ログ・リダイレクトでの漏えい防止 |
| Keychain＋短命Tokenのメモリ払い出し | 短命Tokenのaudience／scope／期限／再発行／失効、永続TokenはJS不可、JS経由悪用の限界 |

Better AuthのBearer pluginはCookieが使えないAPI等に慎重に利用するものと説明される。[S08] Keychainに置くだけでXSSが無害化されるわけではなく、Bridge経由の認証付き操作自体も制限する。

比較後に選定理由、採用ライブラリ版、残存リスク、再現テスト結果を追記する。独自Tokenプロトコルを安易に新設せず、成熟した構成を優先する。

## 暫定採用（2026-12-09）

2026-12-09 JST、本人が暫定方針として **Keychain＋Native HTTP Bridge** を選んだ（HIRANO-393 のコメントに記録）。実機での3方式比較は終わっていないため、これは本採用ではない。本採用までは、以後の設計と PoC の統合はこの方式を前提にする。比較が終わったら本節を確定版に書き換えるか、別方式へ改める。本節には再現テスト結果がまだない。上の「比較後に追記する」項目のうち、再現テスト結果は本採用時に書く。

### 理由

- 本番構成では画面が `capacitor://localhost`、APIが固定のHTTPS hostになる。この Cookie は WebKit が第三者 Cookie として遮断する見込みが高い（[ios-auth-cookie.md](../../../poc/ios-auth-cookie.md) の結論）。`SameSite=None; Secure` を付けても遮断が解除されるとは限らない。custom scheme の扱いは実機で観測していない。
- Native HTTP Bridge はこの遮断の影響を受けない。Keychain の読み書きと認証 header の付与を Native 側だけで行い、さらに認証応答（`set-auth-token`、body の `token`、session 一覧など）を Native 内で消費して endpoint ごとの DTO だけを JS へ返せば、長期 Token を JS に出さない不変条件を満たせる見込みがある（[ios-auth-native-bridge.md](../../../poc/ios-auth-native-bridge.md)）。
- Capacitor の `server.url` で外部の Web を読み込み、API と same-site にする Cookie 構成は軸にしない。Capacitor は `server.url` を live-reload 用とし、本番用途を想定しないと明記している。[S14] Better Auth が挙げる reverse proxy や共有親ドメインの案も、`capacitor://localhost` の画面を same-site にはしない。
- 短命 Token（OAuth）方式は、ローカルでは公式 OAuth の往復を観測しており、条件付きの成立候補である（[ios-auth-short-lived-token.md](../../../poc/ios-auth-short-lived-token.md)）。ただし既発行の JWT が公式 revoke 後もローカル検証で通り即時失効を満たさないこと、`offline_access` の Refresh Token が通常の Session 終了だけでは消えないことへの追加の仕組み（live Session 照合、user cutoff、共有 DPoP replay store など）が要り、部品が最も多い。今回は軸にしない。

### 暫定方式の形

- `CapacitorHttp` を有効にするだけでは採用条件を満たさない。Apple Security.framework と URLSession を使う専用 Native plugin を作る。
- JS 公開 API に Keychain の `get` を置かない。Native 側が Token を読み、送信先を HTTPS・host 完全一致・443 に限り、認証 header を内部で付ける。
- redirect は同一 host を含めて全拒否する。`set-auth-token`、`set-cookie`、`location`、raw body を JS へ返さない。JS へは endpoint ごとの明示 DTO だけを返し、未対応の endpoint・status・body は fail-closed にする。
- Keychain item は `kSecAttrAccessibleWhenUnlockedThisDeviceOnly`、`kSecAttrSynchronizable` なし（iCloud Keychain に同期しない）で保存する。保存時は同期 item を含む同じ識別の既存 item を消して作り直し、失敗したら旧 item を戻さず再認証させる（fail-closed）。
- XSS は解消しない。Native 側の method／path 制限、サーバー側の本人・園・Role・対象の認可、重要操作の再認証を併せて置く。
- Session 失効の正本はサーバーとする。端末の Keychain 削除だけを失効と呼ばない。

### アプリへの組み込み（HIRANO-769、2026-12-18）

上の形をアプリに入れた。Swift はクラウドで build できないため、Simulator と実機での実行、XCTest の実行は Mac で確かめる（手順と結果は [ios-device-validation.md](../../../ios-device-validation.md) の「Native HTTP Bridge でログインする」）。

- 操作表：JS から呼べる API は `packages/contracts/src/native-bridge.ts` の 16 操作だけ（ログイン、Session 確認、ログアウト、Session の利用記録、園一覧、公開機能、ホームのアプリ設定、同意の一覧と記録、AI 実行の受付と結果取得、下書きの作成・読み込み・編集の保存（PUT）・版一覧・版の復元）。method（GET・POST・PUT）、path の型（ID は `^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$`）、query の値、追加してよいヘッダー（`idempotency-key`、`x-minori-organization-id`）、body の有無と上限、成功の status を持つ。Swift の表は `scripts/native-bridge-swift.mjs` が同じ表から作り、試験が食い違いを止める。各操作が API に実在することも試験で確かめる。
- client：`apps/client/app/platform/api-fetch.ts` の `apiFetch` が、ページが `capacitor:` のときだけ Bridge へ回し、Web では今の `fetch` をそのまま呼ぶ。表にない呼び出し、`authorization`・`cookie` などのヘッダー、表にない query、body の型違いは Native を呼ぶ前に止める。client で global の `fetch` を値として使う書き方は harness の `raw-fetch` が止める。
- Native（`apps/ios/native-bridge/`、CocoaPods の local pod）：plugin が JS に出す method は `request` と `cancel` だけ。接続先は Info.plist の `MinoriApiOrigin`（build 設定 `MINORI_API_ORIGIN`）だけで決まり、JS からは変えられない。Release は `https://<host>`（443、パスなし）だけを受け、Debug だけ `http://127.0.0.1:<port>`・`http://localhost:<port>` を許す。Release の build は `MINORI_API_ORIGIN` が https の origin でないと build phase で止まる。URLSession は要求ごとの ephemeral（Cookie・cache・資格情報の保存なし）、redirect は全拒否、応答は受信中に上限で切り、絶対の期限で止める。
- DTO：JS へ返すのは status と、JSON を読み直して作り直した本文だけ。ヘッダーは返さない。ログイン・Session 確認・ログアウトは `status` と `user` の `id`・`name`・`email` だけに投影する。そのほかの操作は API の公開契約（`@minori/contracts`）をそのまま DTO とし、Native は (1) 表の成功 status と決まったエラー status（本文は `code`・`message`・`request_id` だけに投影）以外、(2) `application/json` 以外、(3) Keychain の Token か発行された Token（署名あり・なし、URL エンコードあり・なし）を含む本文、(4) `token`・`set-cookie`・`authorization` などの資格情報のキーを含む本文を拒む。業務の応答をフィールド単位で Swift に写す投影はしていない（契約が Swift と TS の二重管理になるため）。
- サーバー：`x-minori-client: ios-native-bridge` を付けた要求だけを Native の要求とする。Native の要求は `cookie`・`origin`・`sec-fetch-site`・`sec-fetch-mode` を持てず、Native でない要求は `authorization` を持てない（どちらも 400）。Better Auth の Bearer plugin は `requireSignature: true` で入れ、署名のない Token は効かない。ログインの応答は Native にだけ `set-auth-token` で Token を返し、Cookie を返さない。Web の応答には `set-auth-token` を出さない。Native の要求は同一オリジン検査の代わりにこの印で CSRF の対象外とする（Cookie を持たないため）。登録・メール確認・全端末ログアウトなどの認証経路は Native から呼べない（403）。2段階認証を設定したアカウントは Native では 403 `NATIVE_TWO_FACTOR_UNAVAILABLE` を返し、Web でのログインを案内する。
- 印 `x-minori-client` は認証ではない。ブラウザ以外の任意のクライアントは印を付けられるが、Token を持たなければ何もできず、Token を持つ者は Cookie でも同じことができる。印は Bearer を受ける経路を Native に限り、Web の Cookie 経路に Bearer を混ぜないためにある。
- Keychain の Token の中身が壊れていたら消して未ログインとして扱う。ロック中などで一時的に読めないときは消さず、Token の要る操作を `CREDENTIAL_UNAVAILABLE` で止める（ログインは Token を送らないので進める）。保存に失敗したら消して失敗を返す。ログアウトはサーバーの結果によらず、その要求に使った Token を端末から消す。Session 確認が `signed_out` か 401 を返したときも、その要求に使った Token だけを消す。要求の途中で別のログインが保存した新しい Token は消さない（Keychain の読み書きは1つの lock で直列にする）。
- サーバーはログインで返す `set-auth-token` が作った Session と同じかを照合し、違えばその Session を消して 503 を返す。
- URLSession は端末の proxy 設定（MDM・PAC を含む）に従う。Safari と同じ経路で届き、TLS の検証は既定のままにする。

### 参照するライブラリ版（暫定）

| 部品 | 版 | 備考 |
|---|---|---|
| Better Auth | 1.7.5 | Bearer plugin の `set-auth-token` と sign-in の body `token` を Native 側で消費する前提。Token 発行・更新・失効の runtime 契約は未確定。[S08] は v1.6 の文書で、1.7.5 の一次ソース（native-bridge.md の一次資料）との再照合は本採用時に行う |
| Capacitor（`@capacitor/core`、`@capacitor/ios`） | 8.5.2 | plugin 基盤として使う。`CapacitorHttp` は単独では不適合 |
| Apple Security.framework／URLSession | Xcode 26.2 の iOS SDK（OS API） | 第三者の Secure Storage plugin は JS getter を持つため使わない |

版は 2026-09-22 JST の PoC 調査の値で、その後の再調査はしていない。Better Auth と Capacitor の版は、2026-12-09 時点のリポジトリの package.json と一致する。

### 残存リスク

HIRANO-769（2026-12-18）で次の3つは消えた。

- endpoint ごとの DTO 投影が無い：上の「アプリへの組み込み」の DTO で置き換えた。認証の3操作はフィールド単位、ほかは公開契約＋拒否条件である。
- method／path の allowlist が実 API の契約待ち：16 操作の表を作り、API に実在することを試験で確かめる。
- Better Auth の Token 発行の契約が未確定：発行はログインの `set-auth-token`（Bearer plugin、署名必須）、更新はしない（`disableSessionRefresh`。絶対30日と未使用14日はサーバーが判定）、失効はログアウトと全端末ログアウトとサーバーの判定（退園・役割変更・削除）で、端末の Keychain 削除は失効と呼ばない。

残るもの。

- 実機・実 Keychain・Simulator での実行は未確認。証跡は Linux の試験（サーバー、client、操作表）、Mac で回す XCTest（未実行）と、drive シナリオ `ios-native-bridge` である。このシナリオは Web の画面の通信を横取りし、操作表で照合して Native の印と Bearer だけで API へ送り直す（Swift の plugin と同じ規則で応答を検査する）。ログイン → ホーム → メール文案の生成と下書きの保存 → ログアウトが、表にない呼び出し0件で通る。WKWebView・URLSession・Keychain そのものは通らない。
- URLSession の実通信は、PoC の HTTP loopback だけで確かめた。TLS、固定 host、DNS、ATS は未検証。
- 業務の応答は Swift でフィールド単位に投影していない。公開契約に資格情報が混ざると、上の拒否条件に当たらない形（別名のキー、Token 以外の秘密）では JS に届く。
- 2026-12-30 に Simulator（Debug）で、JS への応答・OSLog（native-bridge）・標準出力・アプリの保存領域に Token が出ないことを確かめた。Debug の標準出力には Capacitor 本体が応答の先頭256文字（下書きの本文・メールアドレス）を出す。Release で出ないことはソースで読んだだけで、動かしての確認と、実機・crash 経路の漏えいの検査は残る。
- Keychain の端末再起動、ロック中、backup からの復元、再インストールを確かめていない。
- streaming（T-STREAM-01）は Bridge 化していない。`/api/v1/ai-runs/{runId}/events` は表に無く、テキストの生成は結果の取得（ポーリング）で動く前提である。chunk の Bridge event 化、順序、取消、background 時の限界、切断後の最終結果取得（ADR-052）が未解決。
- 表にない画面（登録、メール確認、2段階認証、招待、管理、画像、ファイル、共有、ホームの最近のAI結果とAI結果の一覧、AIのAPIキー、利用状況の原価など）は iOS で fail-closed になり、使えない。画面のエラーの送信（`POST /api/v1/client-errors`）も表になく、iOS で起きた画面のエラーはサーバーに記録されない。広げるときは操作を表に足す（HIRANO-915）。
- 2段階認証を設定したアカウントは iOS でログインできない。
- Native plugin の Security 境界（操作表、DTO、ログ）を自前で保守する責任が残る。
- XSS から、表にある 16 操作を Bridge 経由で呼べる。読み取りに加えて、同じ園の下書きの本文の上書き（`drafts.update`、512KiB まで）と前の版への巻き戻し（`drafts.restore`）、AI の実行の受付（園の費用がかかる）、同意の記録もできる。下書きの上書きは版と改訂番号で残るが、監査ログには記録しない。
- ログインの要求を途中で取り消すと、サーバーが作った Session は端末に Token が残らないままサーバーに残る。同じくログイン中に別のアカウントでログインし直すと、古い Session はサーバーに残る（端末の Token は上書きされる）。絶対30日・未使用14日で失効するまでの間、全端末ログアウトでしか消えない。
- Debug の `http://localhost:<port>` を URLSession が ATS の例外なしで送れるかは Simulator で確かめていない（WKWebView の読み込みでは通った）。通らなければ `http://127.0.0.1:<port>` を使う。
- 本番の Workers Logs（observability 有効）に `authorization` ヘッダーが残るかを確かめていない。開発の Worker で記録を見て、残るなら伏せる設定を足す。

### 本採用までに残るもの

- 3方式の同一条件による実機試験（HIRANO-390、391、392）。Cookie 方式も、第三者 Cookie 遮断が実機で起きるかを一度確かめる。
- 前提のうち、実機での起動（HIRANO-389）は 2026-12-09 に iPhone 実機で Personal Team の signed build を起動できた（[ios-device-validation.md](../../../ios-device-validation.md)）。固定 URL（HIRANO-383）は同日に開発環境を `https://minori-v2-dev.<account-subdomain>.workers.dev` へ deploy した（[cloudflare-development.md](../../../cloudflare-development.md)）。どちらも認証は試していない。固定 URL 上の登録→メール確認→ログインは、メール配送が未設定（HIRANO-387）のため未確認である。
- 08 の T-AUTH-02 の条件どおり、iOS 実機の正常系20回中20回（iPhone／iPad の記録を含む）と、長期 Token の JS 永続ストレージ・ログ・URL・解析イベント・crash report への保存0件を記録する。
- 比較の結果、Native HTTP Bridge も安全に成立しなければ、iOS 配布を止め、代替（Expo など）を別 ADR で評価する。安全要件は下げない。

## 不変条件

長期TokenをlocalStorage、IndexedDB、Preferences、ログ、URL、解析イベントへ保存しない。全端末失効、退園、役割変更、絶対30日／未使用14日、重要操作再認証をサーバーで評価する。バックグラウンドの自動通信だけで未使用期限を無限延長しない。

メール確認前は通常セッションを発行しない。確認待ち画面と確認再送は限定的に利用可能。既存アカウントのメール変更は再認証・新アドレス確認を経て反映する。

## 仮ドメインとUniversal Links

独自ドメインの購入は前提としない。管理可能な固定のCloudflare割当サブドメインで、AASAをHTTPS・正しいMIME・認証不要で返し、Associated Domainsに正確なホストとTeam／Bundleを設定する案を検証する。[S01,S05] Phase 0ではXcode署名の実機、P1ではTestFlightで成立を確認する。いずれも未検証である。

デプロイごとに変わるPreview URLを認証やリンク復帰の恒久URLにしない。Apple側の取得に必要なAASAをCloudflare AccessやBot Challengeで塞がない。アプリ本体の認証は別に維持する。

リンクで長期セッションを受け渡さない。確認・招待を継続する必要最小限の状態を扱い、期限、一度だけの消費、対象操作、宛先、改ざん、リプレイを検査する。アプリ未導入時はWebへフォールバックする。

仮ホストでUniversal Linksが成立しない場合、原因と安全な代替復帰方式をADRへ記録する。アプリへ戻れることを合格条件とし、Webでしか動かない検証をiOS合格と呼ばない。独自ドメイン購入やUX変更が必要ならChange Requestで扱う。

## 合格証跡

08の認証・リンク試験を採用する。iPhone／iPad、ビルド版、OS、通信条件、バックグラウンド／強制終了、期限切れ、Token流出検査を記録する。SimulatorだけではTestFlight配布完了にしない。
