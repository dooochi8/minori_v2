# ADR-050：iOS認証・リンク復帰

状態：比較方針承認、実機未検証。関連：Q62、Q63、Q57、Q60、Q79、Q80。

## 比較する方式

| 候補 | 検証点 |
|---|---|
| WKWebViewのCookie Session | HttpOnly／Secure、Origin／SameSite、CSRF、再起動、強制失効、fetch streaming |
| Keychain＋Native HTTP Bridge | 永続TokenをJSへ返さない、送信先allowlist、ストリーミング、ログ・リダイレクトでの漏えい防止 |
| Keychain＋短命Tokenのメモリ払い出し | 短命Tokenのaudience／scope／期限／再発行／失効、永続TokenはJS不可、JS経由悪用の限界 |

Better AuthのBearer pluginはCookieが使えないAPI等に慎重に利用するものと説明される。[S08] Keychainに置くだけでXSSが無害化されるわけではなく、Bridge経由の認証付き操作自体も制限する。

比較後に選定理由、採用ライブラリ版、残存リスク、再現テスト結果を追記する。独自Tokenプロトコルを安易に新設せず、成熟した構成を優先する。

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
