# ADR-050：iOS認証・リンク復帰

状態：**暫定採用（Keychain＋Native HTTP Bridge）・実機未検証**。3方式の同一条件による実機比較は未了で、本採用ではない。関連：Q62、Q63、Q57、Q60、Q79、Q80。

## 比較する方式

| 候補 | 検証点 |
|---|---|
| WKWebViewのCookie Session | HttpOnly／Secure、Origin／SameSite、CSRF、再起動、強制失効、fetch streaming |
| Keychain＋Native HTTP Bridge | 永続TokenをJSへ返さない、送信先allowlist、ストリーミング、ログ・リダイレクトでの漏えい防止 |
| Keychain＋短命Tokenのメモリ払い出し | 短命Tokenのaudience／scope／期限／再発行／失効、永続TokenはJS不可、JS経由悪用の限界 |

Better AuthのBearer pluginはCookieが使えないAPI等に慎重に利用するものと説明される。[S08] Keychainに置くだけでXSSが無害化されるわけではなく、Bridge経由の認証付き操作自体も制限する。

比較後に選定理由、採用ライブラリ版、残存リスク、再現テスト結果を追記する。独自Tokenプロトコルを安易に新設せず、成熟した構成を優先する。

## 暫定採用（2026-12-09）

2026-12-09 JST、本人が暫定方針として **Keychain＋Native HTTP Bridge** を選んだ（HIRANO-393 のコメントに記録）。実機での3方式比較は終わっていないため、これは本採用ではない。以下を本文の前提とし、比較が終わったら本節を確定版に書き換えるか、別方式へ改める。

### 理由

- 本番構成では画面が `capacitor://localhost`、APIが固定のHTTPS hostになる。この Cookie は WebKit が第三者 Cookie として遮断する見込みが高い（[ios-auth-cookie.md](../../../poc/ios-auth-cookie.md) の結論）。`SameSite=None; Secure` を付けても遮断は解除されない。
- Native HTTP Bridge はこの遮断の影響を受けない。Keychain の読み書きと認証 header の付与を Native 側だけで行えば、長期 Token を JS に出さない不変条件を満たせる（[ios-auth-native-bridge.md](../../../poc/ios-auth-native-bridge.md)）。
- サーバーから Web を読み込んで same-site にする Cookie 構成は、Capacitor が本番用途を想定していないため軸にしない。
- 短命 Token（OAuth）方式は、Refresh Token の保管、期限、失効、DPoP の replay store など部品が最も多い（[ios-auth-short-lived-token.md](../../../poc/ios-auth-short-lived-token.md)）。今回は軸にしない。

### 暫定方式の形

- `CapacitorHttp` を有効にするだけでは採用条件を満たさない。Apple Security.framework と URLSession を使う専用 Native plugin を作る。
- JS 公開 API に Keychain の `get` を置かない。Native 側が Token を読み、送信先を HTTPS・host 完全一致・443 に限り、認証 header を内部で付ける。
- redirect は同一 host を含めて全拒否する。`set-auth-token`、`set-cookie`、`location`、raw body を JS へ返さない。JS へは endpoint ごとの明示 DTO だけを返し、未対応の endpoint・status・body は fail-closed にする。
- Keychain item は `kSecAttrAccessibleWhenUnlockedThisDeviceOnly`、非同期で保存する。
- XSS は解消しない。Native 側の method／path 制限、サーバー側の本人・園・Role・対象の認可、重要操作の再認証を併せて置く。
- Session 失効の正本はサーバーとする。端末の Keychain 削除だけを失効と呼ばない。

### 採用ライブラリ版（暫定の参照基準）

| 部品 | 版 | 備考 |
|---|---|---|
| Better Auth | 1.7.5 | Bearer plugin の `set-auth-token` と sign-in の body `token` を Native 側で消費する前提。Token 発行・更新・失効の runtime 契約は未確定 |
| Capacitor（`@capacitor/core`、`@capacitor/ios`） | 8.5.2 | plugin 基盤として使う。`CapacitorHttp` は単独では不適合 |
| Apple Security.framework／URLSession | Xcode 26.2 の iOS SDK（OS API） | 第三者の Secure Storage plugin は JS getter を持つため使わない |

### 残存リスク

- 実機・実 Keychain・実アプリへの統合は未実施。証跡はローカル harness と合成試験（`poc/ios-auth/native-bridge/`）だけである。
- streaming（T-STREAM-01）は未実装。chunk の Bridge event 化、順序、取消、background 時の限界、切断後の最終結果取得（ADR-052）が未解決。
- Better Auth の Token 発行 endpoint、更新タイミング、失効応答、再認証の契約が未確定。
- Native plugin の Security 境界（allowlist、DTO 投影、ログ）を自前で保守する責任が残る。
- XSS から許可済み操作を Bridge 経由で呼べる。

### 本採用までに残るもの

- 3方式の同一条件による実機試験（HIRANO-390、391、392）。Cookie 方式も、第三者 Cookie 遮断が実機で起きるかを一度確かめる。
- 実機での起動（HIRANO-389：署名 Team が未設定）と、固定 URL の用意（HIRANO-383）が先に必要である。
- T-AUTH-02 を iPhone 実機で20回中20回、長期 Token の JS 永続ストレージ・ログ・URL・解析イベント・crash report への保存0件で記録する。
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
