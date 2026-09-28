# Phase 0 証跡対応表

基準日は2026-09-28 JST、対象commitは `6527d89b880bdd22b55a6950da7f3df9fd4b4466`（main、HIRANO-374/HIRANO-375/HIRANO-376/HIRANO-377/HIRANO-378のPR33/35/36/37とPR39取り込み済み）です。Go/No-Goは**未判定**です。本資料は判定材料の索引であり、要件基準点 `docs/requirements/v0.6/` を変更しません。

正本データは [`evidence-matrix.json`](evidence-matrix.json) です。`node scripts/verify-phase0-evidence.mjs` は、08の全対象Test ID、11のPhase 0対象要件、重複、参照切れ、基点外commit、状態・残Gateの欠落を検査します。commitの存在と基点祖先関係には完全なGit履歴が必要で、浅いcloneや基点未取得は成功扱いせず検査を停止します。`baselineMaxPrNumber` はPR参照の補助境界であり、commitが基点に含まれる根拠の代替にはしません。

## 2026-09-28更新範囲

現行mainへ取り込み済みの次のPRとmerge commitを実取得し、該当する要件/Test IDのローカル証跡へ反映しました。

| PR | Issue | merge commit | 対応表への反映 |
|---:|---|---|---|
| [#26](https://github.com/dooochi8/minori_v2/pull/26) | HIRANO-379 | `a808fab0ab628c08365edebb41199d5bf3d754ca` | T-DOC-01の証跡表・検査器の初版 |
| [#27](https://github.com/dooochi8/minori_v2/pull/27) | HIRANO-378 | `c2c1304012c164e88205da189ba5c4abbc7c3ca1` | T-PLAT-01のローカルWebシェル証跡 |
| [#28](https://github.com/dooochi8/minori_v2/pull/28) | HIRANO-377 | `74588f7c1612029f698dffd82994a461c031e826` | T-FILE-01、T-TENANT-01、T-SAFE-02のlocal D1/R2証跡 |
| [#30](https://github.com/dooochi8/minori_v2/pull/30) | HIRANO-383 | `946d64feed2d02339319c2483766b147f707f128` | T-RELEASE-01の公開前検査証跡 |
| [#31](https://github.com/dooochi8/minori_v2/pull/31) | HIRANO-388 | `92d34d64a40d73665adf64284b24f6e993b72106` | T-AUTH-03のSession activity証跡 |
| [#32](https://github.com/dooochi8/minori_v2/pull/32) | HIRANO-387 | `a38b44395027002bc3b814831ad808d9bada2511` | T-AUTH-01の送信回数制限証跡 |
| [#33](https://github.com/dooochi8/minori_v2/pull/33) | HIRANO-374 / HIRANO-378 | `f63441e947835f8740bfb7ff16a991a8e0b60480` | T-PLAT-01/T-OFF-01/T-AUTH-03/T-TENANT-01のlocal Session・園一覧・下書き清掃・ブラウザ証跡 |
| [#35](https://github.com/dooochi8/minori_v2/pull/35) | HIRANO-375 / HIRANO-376 | `6ec7470dad9b39405e3108ffd674c75ad3d90d36` | T-DIFY-01/T-AI-01/T-RETRY-01/T-COST-01/T-COST-02/T-IDEM-01/T-STREAM-01/T-DISPATCH-01/T-DB-01のlocal D1永続受付・Usage予約・dispatch lease・migration証跡 |
| [#36](https://github.com/dooochi8/minori_v2/pull/36) | HIRANO-377 | `cce87aab4985b94adb3f67bbfd79b8f2b98b98a9` | T-OFF-01のIndexedDB lifecycle・世代guard・遅延401/cleanup失敗自動検証 |
| [#37](https://github.com/dooochi8/minori_v2/pull/37) | HIRANO-374 / HIRANO-375 / HIRANO-376 / HIRANO-377 | `8820b16a8e963ad22110a025fa9490a598f42577` | T-TENANT-01/T-ROLE-01/T-MEMBER-01/T-FILE-01/T-DIFY-01/T-AI-01/T-COST-01/T-IDEM-01/T-DISPATCH-01/T-DB-01の実Cookie・local D1/R2 HTTP境界とmigration証跡 |
| [#39](https://github.com/dooochi8/minori_v2/pull/39) | HIRANO-374 / HIRANO-375 / HIRANO-376 / HIRANO-377 / HIRANO-379 | `6527d89b880bdd22b55a6950da7f3df9fd4b4466` | T-INVITE-01/T-MEMBER-01/T-FILE-01/T-AI-01/T-RETRY-01/T-COST-01/T-STREAM-01/T-DISPATCH-01/T-DB-01の招待・再入園、AI完了/Usage/結果GET-SSE、添付耐久再送、正式0012/0013証跡 |

PR29（HIRANO-413 / ECC・Astra設定）はopenの別件のため、本対応表の基点・証跡・判定には含めません。
PR38（未merge）も本対応表の基点・証跡・判定には含めません。

PR37のGitHub CI `36385374673` はroot230/API169/DB15の計414件、lint・boundary・typecheck・Web build・Worker dry-runを成功しました。実Cookie結合6件のうち、新規4件はlocal D1/R2、既存2件はlocal D1のHTTP境界として反映していますが、実Provider・課金・実メール・remote D1/R2・実機は未実施です。
PR39のGitHub CI `36404917008` はroot231/API206/DB15の計452件、lint・boundary・typecheck・Web build・Worker dry-runを成功しました。PR39の実Cookie結合9件は招待/再入園、AI結果GET/SSE、添付初期化再送・commit応答喪失などのlocal workerd/D1/R2範囲で、新規のlocal合成試験とは分離して反映しています。実Provider・課金・実メール・remote D1/R2・実署名PUT・実機は未実施です。

## 状態の意味

- `確認済み`: 記載した範囲を記載環境で確認済み。要件全体の合格とは限りません。
- `partial`: 一部の証跡はあるが、受入条件の一部または実環境が未検証です。
- `未実施`: 試験・操作を実施していません。
- `未取得`: 実施有無または結果を裏付ける証跡を取得できていません。

ローカル、合成データ、mock、Simulatorの成功は、実メール、実Provider、remote Cloudflare、実iPhone/iPad、TestFlightの合格へ読み替えません。単体テスト件数は20回・95%等の観測条件を代替しません。

## 対応状況

| 要件 | Test | 状態 | 既存証跡の環境 | 未検証事項 |
|---|---|---|---|---|
| REQ-PLAT-01 | T-PLAT-01 | partial | ローカルbuild・Simulator・local workerd/D1/R2・Codexブラウザ（園選択=c01d890、Session lifecycle=b8ae415）・合成Session | 実iPhone/iPad・同一契約・TestFlight |
| REQ-PLAT-02 | T-OFF-01 | partial | Node・fake-indexeddb（自動）・local workerd/D1・Codexブラウザ・native IndexedDB（実ブラウザ）・合成Session | local Sessionのlogout/期限切れ401/revokeAll要求401/A→B清掃は確認済み。実機、添付非永続、元の園への安全な再送、自動保存 |
| REQ-AUTH-01 | T-AUTH-01 | partial | local workerd/D1・fake配送・送信回数制限 | 実メールを含む20/20 |
| REQ-AUTH-02 | T-AUTH-02 | partial | 静的検査・Vitest・Simulator | 実機20/20、JS保存0件 |
| REQ-AUTH-03 | T-LINK-01 | 未実施 | なし | 実ブラウザ・実メールを含む招待復帰20回（19/20以上、認可迂回0件）は未実施。実メールprovider設定・到達はHIRANO-387 |
| REQ-AUTH-04 | T-AUTH-03 | partial | local workerd/D1・fake clock・明示操作activity・実ブラウザSession lifecycle | 重要操作全体、実メール・実機・remote環境 |
| REQ-ORG-01 | T-ORG-01 | 未実施 | なし | 招待制の園作成・未承認AI拒否 |
| REQ-ORG-02 | T-TENANT-01 | partial | Node・local D1・local workerd/D1・実Session Cookie・Codexブラウザ（API/router14件=c01d890、A/B表示=b8ae415） | remote D1・実園・実機、複数tab全競合、Role変更/退園等の公開更新経路 |
| REQ-ORG-03 | T-ROLE-01 | partial | Node・local D1・local Miniflare D1・local workerd/D1・実Cookie | 本文resource、remote D1・実園・実機・cross-originブラウザ |
| REQ-ORG-04 | T-INVITE-01 | partial | local Miniflare D1・合成delivery・local workerd/D1・実Cookie | 実メール送受信・到達、実ブラウザ、remote D1、T-LINKの実メール20回・認可迂回0件 |
| REQ-ORG-05 | T-MEMBER-01 | partial | local D1・local workerd/D1・実Cookie・合成Membership・合成delivery | 処理中失効、派生成果物、remote D1・実園・実機 |
| REQ-FILE-01 | T-FILE-01 | partial | local Miniflare D1/R2・合成PNG/issuer・local workerd/D1/R2・実Cookie | 実R2 95%、署名PUT、公開API・Client/iOS、remote R2、孤児清掃 |
| REQ-AI-01 | T-DIFY-01 | partial | Node・合成Provider、local Miniflare D1・合成Run・local workerd/D1・実Cookie | 公開v2経路のDify通信0の観測、実Provider、remote環境 |
| REQ-AI-02 | T-AI-01 | partial | Node・mock Adapter、local Miniflare D1・合成Run/Provider、local workerd/D1・実Cookie | 実Adapter、Schema、秘密値ログ、実Provider、remote Queue |
| REQ-AI-04 | T-RETRY-01 | partial | Node・mock Provider、local Miniflare D1・合成dispatch/completion | 実Provider失敗分類・実費・受付不明の実環境 |
| REQ-COST-01 | T-COST-01 | partial | Node・local D1・合成Usage、AI完了同一batch・local workerd/D1・実Cookie | 実Provider Usage/請求・Run公開接続・remote競合・実費照合 |
| REQ-COST-03 | T-COST-02 | partial | Node・local D1・合成並行入力、AI dispatch lease | remote並行、月跨ぎ、再通知、クラッシュ復旧 |
| REQ-API-01 | T-IDEM-01 | partial | Node・合成Run、local Miniflare D1・合成Usage・local workerd/D1・実Cookie | 公開remote POST・current Session/membership認可のremote受入・障害時の二重タップと再送 |
| REQ-API-02 | T-STREAM-01 | partial | Node・fixture SSE、local Miniflare D1・合成completion、local workerd/D1・実Cookie | SSE公開mount、remote/実永続経路、iOS切断で95% |
| REQ-API-03 | T-DISPATCH-01 | partial | Node・合成Run、local Miniflare D1・合成Usage/completion・local workerd/D1・実Cookie | 公開remote 202・Queueへのmount、remote D1・crash recovery・Provider境界の再配信 |
| REQ-DATA-01 | T-DB-01 | partial | local D1・空/更新migration fixture、0009/0010/0011/0012/0013 | remote D1・backup/restore・実運用途中失敗 |
| REQ-PRIV-01 | T-CONSENT-01 | 未実施 | なし | 同意、撤回、期限、越境拒否 |
| REQ-SAFE-01 | T-SAFE-02 | partial | Node・local workerd・local D1/R2 | 危険入力、HTML、SSRF、PII、添付統合、実R2 |
| REQ-OPS-02 | T-LOG-01 | partial | local workerd・否定試験 | 本番相当ログ横断監査 |
| REQ-RELEASE-01 | T-RELEASE-01 | partial | ローカルbuild・Simulator | 固定仮URL、実機、TestFlight |
| REQ-GOV-01 | T-DOC-01 | partial | Git・要件基準点 | 判定者承認と全外部証跡 |

## 未取得・未実施のGate

- 実費、実Provider呼出数、既知重大欠陥件数は**未取得**です。0円・0回・0件とは推測しません。
- 実メールproviderの設定、登録・確認メールの送信・到達は[HIRANO-387](https://linear.app/dooochi/issue/HIRANO-387)のT-AUTH-01担当範囲で追跡します。
- 招待発行・所属承認・招待から元リンクへの復帰のうち、localの期限・再送・別メール・既参加・再入園はPR39で部分確認済みです。実ブラウザ・実メール20回と認可迂回0件の受入は[HIRANO-374](https://linear.app/dooochi/issue/HIRANO-374)のT-LINK-01/T-INVITE-01担当範囲で追跡します。実メールprovider設定・到達そのものはHIRANO-387のGateと重複させません。
- Cloudflare固定仮URL・remote D1/R2は[HIRANO-383](https://linear.app/dooochi/issue/HIRANO-383)の既存手順・担当範囲で追跡します。
- 実iPhone/iPad、署名、Associated Domains、TestFlightは[HIRANO-389](https://linear.app/dooochi/issue/HIRANO-389)の既存手順・担当範囲で追跡します。本資料から新しい設定操作は要求しません。
- 実Providerは費用上限確定後に[HIRANO-375](https://linear.app/dooochi/issue/HIRANO-375)で追跡します。
- Go/No-Goと重大欠陥0件の最終確認は[HIRANO-379](https://linear.app/dooochi/issue/HIRANO-379)で行います。

この基点以後の並列PRは、mergeされて対象commitを更新し、同じ検査を再実行するまで本表の確認済み証跡へ含めません。外部サービス、実メール、実Provider、remote Cloudflare、実機の結果は、ローカル証跡の追加だけで補完しません。
