# 外部ベータ前の確認表

外部ベータ（07 の G3：3〜5園・20〜50人・4週間）を始める前に、何が済んでいて何が残っているかを1枚にまとめる。Go／No-Go を決めるのは本人で、この表は判断の材料にとどめる（判定は HIRANO-774 の対象外）。完了範囲と Gate の正本は [07 配布・移行・完了条件](requirements/v0.7/07-release-migration.md)、Phase 0 の合格条件の正本は [08 Phase 0 PoC・受入試験計画](requirements/v0.7/08-phase0-test-plan.md)で、この表はそれを書き換えない。

基準：2026-12-18 11:05 JST、main `afc67de3213b6b52cda7cff1631c50e902b01293`（HIRANO-770 のマージ後）。Linear の状態は同じ時刻に読んだ。下の実行記録の試験は、その1つ前の main `1fc28e7` で回した（`afc67de` の差分はサポートのページだけで、記録した試験のファイルに触れていない）。

## 表の読み方

- 状態：`済` は証跡を読んで（または下の「実行記録」で実行して）確かめたもの。`未` は残っているもので、必ず追跡先のイシューがある。`対象外` はこの表で扱わない理由を書いたもの。
- 誰：`自動` は CI の試験が毎回確かめるもの、`inner` は作業スレッド（Claude）が実装・確認するもの、`本人` は本人の Mac・実機・アカウントでしかできないもの。本人の `未` の行は、下の「本人が確かめる手順」に1行ずつの手順がある。
- local・合成・mock の `済` は、remote・実機・実 Provider・実メールの合格に読み替えない（08「Phase 0判定対象」）。そのため多くの Test ID は、local の `済` の行と remote の `未` の行に分けた。
- 表の形と網羅は `node scripts/verify-beta-readiness.mjs` が照合する（`tests/beta-readiness.test.mjs` が CI で回す）。08 の Phase 0 の Test ID 26件が `済` か `未` の行の根拠にあること、根拠の Test ID が要件にあること、`済` に証跡、`未` に追跡先、本人の `未` に手順があること、証跡の列に書いたファイルが実在することを確かめる。手順の中のリンクやコマンドは照合しない。
- 07 の G2（最初のリリースの15機能と内部 TestFlight）のうち、外部ベータに要るもの（15機能の実 Provider、画像完了通知、内部 TestFlight）も行にした。G4（申請前）だけのもの（App Store の掲載情報など）は入れていない。

## 1. Phase 0 の26件（08）

| ID | 確認すること | 根拠 | 状態 | 証跡・追跡先 | 誰 |
|---|---|---|---|---|---|
| BR-01 | Web・iPhone・iPad で同じ API に、ログイン→園選択→テキスト AI の実行と結果取得→ログアウトが全件通る | REQ-PLAT-01 / T-PLAT-01（remote＋実機） | 未 | HIRANO-772（Web と WebKit）、HIRANO-769（iOS のログイン）、HIRANO-610（本番の AI） | 本人 |
| BR-02 | 端末下書きの scope・7日期限・世代の守り、ログアウト・Session 失効・アカウント切替での消去、再送判定（local） | REQ-PLAT-02 / T-OFF-01（local 可） | 済 | `tests/offline-lifecycle.test.mjs`、`tests/offline-draft-indexeddb.test.mjs`（実行記録 R-01） | 自動 |
| BR-03 | 作成画面の入力を端末下書きにつなぎ、添付を永続保存せず、元の園・本人・Idempotency Key で再送する | REQ-PLAT-02 / T-OFF-01 | 未 | HIRANO-778（作成画面はまだ端末下書きを使っていない） | inner |
| BR-04 | iOS 実機で、ログアウト・Session 失効・アカウント切替のあと旧本人の下書きが残らない（1系列） | REQ-PLAT-02 / T-OFF-01（実機で消去1系列） | 未 | HIRANO-778 | 本人 |
| BR-05 | 登録・確認・ログイン・ログアウトの流れと送信回数制限（local、fake 配送） | REQ-AUTH-01 / T-AUTH-01 | 済 | `apps/api/tests/registration.test.mjs`（実行記録 R-15） | 自動 |
| BR-06 | 実メールを含む登録→確認→ログイン→ログアウトを20回中20回 | REQ-AUTH-01 / T-AUTH-01 | 未 | HIRANO-626 | 本人 |
| BR-07 | iOS で正常系20回中20回、長期 Token の JS 永続ストレージ・ログ・URL・解析・crash report への保存0件 | REQ-AUTH-02 / T-AUTH-02 | 未 | HIRANO-769、HIRANO-393 | 本人 |
| BR-08 | 招待→登録→メール確認→元の招待の受け入れを20回くり返す（local、fake 配送） | REQ-AUTH-03 / T-LINK-01 | 済 | [PR #314](https://github.com/dooochi8/minori_v2/pull/314)、`apps/api/tests/link-return.test.mjs`（実行記録 R-04） | 自動 |
| BR-09 | 実メールで招待→登録→確認→復帰を20回中19回以上、認可迂回0件 | REQ-AUTH-03 / T-LINK-01 | 未 | HIRANO-781（HIRANO-625 の後） | 本人 |
| BR-10 | 絶対30日・未使用14日の境界の直前・同時刻・直後（Fake clock） | REQ-AUTH-04 / T-AUTH-03（local 可） | 済 | `apps/api/tests/session.test.mjs`（実行記録 R-06） | 自動 |
| BR-11 | 06 の重要操作の一覧を決め、再認証なしで実行できた件数0（owner の移譲などに再認証がない） | REQ-AUTH-04 / T-AUTH-03 | 未 | HIRANO-777 | inner |
| BR-12 | 一般利用者が園を作れない（Better Auth Organization の作成経路が 401・404 で件数0）、運営の承認・却下、運営 CLI での最初の園（local） | REQ-ORG-01 / T-ORG-01 | 済 | [PR #365](https://github.com/dooochi8/minori_v2/pull/365)、`apps/api/tests/registration.test.mjs`、`apps/api/tests/organization-applications.test.mjs`、`apps/api/tests/owner-bootstrap.test.mjs`（実行記録 R-07・R-15） | 自動 |
| BR-13 | 園に結び付く全 API を他園の ID で呼んでも取れない（local D1・実 Cookie） | REQ-ORG-02 / T-TENANT-01 | 済 | [PR #323](https://github.com/dooochi8/minori_v2/pull/323)、`apps/api/tests/tenant-isolation.test.mjs`（実行記録 R-02・R-05） | 自動 |
| BR-14 | 自己昇格0件、admin の owner 付与0件、最後の owner の喪失0件、Role 変更・退園の拒否（local） | REQ-ORG-03 / T-ROLE-01、REQ-ORG-05 / T-MEMBER-01 | 済 | `tests/tenancy-domain.test.mjs`、`apps/api/tests/tenant-db.test.mjs`、`apps/api/tests/membership-router.test.mjs`、`apps/api/tests/service-auth-integration.test.mjs`（実行記録 R-02・R-05・R-08） | 自動 |
| BR-15 | 招待の再送・取消・期限・同時 accept・別メールのプロパティテスト（local、fake 配送） | REQ-ORG-04 / T-INVITE-01 | 済 | `apps/api/tests/invitation-property.test.mjs`（実行記録 R-09） | 自動 |
| BR-16 | 実メール＋remote で招待の故障注入条件を各1回以上（二重参加0件、旧 Token・別メール・GET だけでの参加0件、取消の復活0件） | REQ-ORG-04 / T-INVITE-01（実メール＋remote） | 未 | HIRANO-781（HIRANO-625 の後） | 本人 |
| BR-17 | R2 への通常のアップロード、署名、MIME・容量・他園の拒否、再送（local の Miniflare R2） | REQ-FILE-01 / T-FILE-01 | 済 | `apps/api/tests/files-router.test.mjs`、`apps/api/tests/files-presigned-upload.test.mjs`（実行記録 R-14） | 自動 |
| BR-18 | `apps` と `packages` のソース・設定に Dify の呼び出し・Secret が無い | REQ-AI-01 / T-DIFY-01 | 済 | `tests/dify-removed.test.mjs`（実行記録 R-17） | 自動 |
| BR-19 | 採用 Adapter で出力 Schema を通る実行、Capability 不足時の呼び出し0件、秘密値の漏えい0件（mock・合成 Provider） | REQ-AI-02 / T-AI-01 | 済 | [PR #523](https://github.com/dooochi8/minori_v2/pull/523)、`tests/claude-text-adapter.test.mjs`、`tests/gemini-image-adapter.test.mjs`、`apps/api/tests/ai-worker-runtime.test.mjs`（このファイルの実行記録は R-12） | 自動 |
| BR-20 | 実 Provider で T-AI-01 の実行、T-RETRY-01 の失敗分類、T-COST-01 の実 Usage・請求の照合、実費と実 Provider 呼出数の記録 | REQ-AI-02 / T-AI-01、REQ-AI-04 / T-RETRY-01、REQ-COST-01 / T-COST-01 | 未 | HIRANO-610（費用上限の承認は本人）、HIRANO-808（園ごとの API キー） | inner |
| BR-21 | 限定昇格の規則（Attempt 2 は機械的失敗だけ、3回目は実行しない）をドメインの試験で、202 後の dispatch と再配信を local D1 で確かめた | REQ-AI-04 / T-RETRY-01、REQ-API-03 / T-DISPATCH-01 | 済 | `tests/ai-run-domain.test.mjs`、`apps/api/tests/ai-dispatch-worker.test.mjs`、`apps/api/tests/ai-persistence.test.mjs`（実行記録 R-12・R-18） | 自動 |
| BR-38 | 実行の経路で、機械的失敗のときだけ同じ Run の Attempt 2 を始める。Provider 結果の全18分類のうち Attempt 2 を始めるのは機械的失敗の6種だけ、Attempt 3 以上0件、受付不明の再送0件、追加予約が上限を超えるときは昇格しない（local D1）。本番の Worker はまだ Attempt 2 の行き先を渡さないので、本番で昇格が起きるのは実 Provider の接続（BR-20、HIRANO-610）で行き先のモデルを決めた後 | REQ-AI-04 / T-RETRY-01 | 済 | `apps/api/tests/ai-dispatch-escalation.test.mjs`、`tests/usage-domain.test.mjs` | 自動 |
| BR-22 | 台帳と実行・精算の整合、同じ園の並行予約・残枠境界で二重消費0件（local D1） | REQ-COST-01 / T-COST-01、REQ-COST-03 / T-COST-02 | 済 | `apps/api/tests/usage-repository.test.mjs`、`apps/api/tests/usage-reconciliation.test.mjs`（実行記録 R-13） | 自動 |
| BR-23 | 二重タップ・通信再送で二重 Run・二重消費0件（local D1） | REQ-API-01 / T-IDEM-01 | 済 | `apps/api/tests/ai-acceptance-router.test.mjs`、`apps/api/tests/files-idempotency.test.mjs`（実行記録 R-12・R-14） | 自動 |
| BR-24 | 開発環境（remote）で1系列ずつ：T-TENANT-01、T-ROLE-01 の同時操作、T-MEMBER-01（SSE 購読中の失効を含む）、T-ORG-01、T-FILE-01 の95%、T-COST-02、T-IDEM-01、T-DISPATCH-01 の4つのクラッシュ点、T-DIFY-01 の通信0件、T-CONSENT-01、T-AUTH-03 | REQ-ORG-02 / T-TENANT-01、REQ-ORG-03 / T-ROLE-01、REQ-ORG-05 / T-MEMBER-01、REQ-ORG-01 / T-ORG-01、REQ-FILE-01 / T-FILE-01、REQ-COST-03 / T-COST-02、REQ-API-01 / T-IDEM-01、REQ-API-03 / T-DISPATCH-01、REQ-AI-01 / T-DIFY-01、REQ-PRIV-01 / T-CONSENT-01、REQ-AUTH-04 / T-AUTH-03 | 未 | HIRANO-779 | inner |
| BR-25 | SSE の切断9パターンを各10回、全体で95%以上の最終結果を取り戻す（iOS のバックグラウンド・強制終了は実機） | REQ-API-02 / T-STREAM-01 | 未 | HIRANO-780。Web で自動で回せる7パターンは、HIRANO-804 の修正の後、ローカルの合成モードで70回中70回が自動で戻った（`docs/verification/t-stream-01-sse-recovery.md`、実行記録 R-22。直す前は R-21 の0回）。残りは iOS の2パターンと固定 URL | inner |
| BR-26 | 空 DB への全 migration、更新、途中失敗からの再適用、UNIQUE・CHECK・FK・trigger（local D1） | REQ-DATA-01 / T-DB-01 | 済 | `packages/db/tests/migrations.test.mjs`（実行記録 R-16） | 自動 |
| BR-27 | 空の本番 D1 にその時点の全 migration（0000〜0035 の36件）を当て、履歴と trigger（19件）をローカルの SQL と照合した。0036 以降は BR-71 で当てる | REQ-DATA-01 / T-DB-01（remote D1） | 済 | HIRANO-731 のコメント（2026-12-17 11:44 JST、本人の Mac で実施） | 本人 |
| BR-28 | 直前版からの更新後に認証・園参加・AI 受付が通る（remote D1） | REQ-DATA-01 / T-DB-01 | 未 | HIRANO-779（開発）、HIRANO-731（本番） | inner |
| BR-29 | 登録時の規約・プライバシーの同意（目的・版・時刻）の保存と撤回の追記（local） | REQ-PRIV-01 / T-CONSENT-01 | 済 | [PR #277](https://github.com/dooochi8/minori_v2/pull/277)、`apps/api/tests/consent.test.mjs`（実行記録 R-11） | 自動 |
| BR-30 | 危険入力・raw HTML・危険 URL・SSRF・添付・PII 警告の Fixture と期待結果の表を、API と画面で照合して不一致0件（local の Worker・D1・R2、合成 Provider） | REQ-SAFE-01 / T-SAFE-02（local） | 済 | `docs/verification/t-safe-02-fixtures.md`、`tests/t-safe-02.test.mjs`（実行記録 R-20）。要録・イラストで個人情報の注意が出ない現状は、表の PII-03・04 が今の挙動として固定し、HIRANO-794 で直す | 自動 |
| BR-79 | T-SAFE-02 の Fixture を開発環境の固定 URL で照合する | REQ-SAFE-01 / T-SAFE-02（remote） | 未 | HIRANO-779 | inner |
| BR-31 | 通常ログ・エラー応答・SSE・監査ログに本文・ファイル名・Token が出ない（local の走査） | REQ-OPS-02 / T-LOG-01 | 済 | [PR #311](https://github.com/dooochi8/minori_v2/pull/311)、`apps/api/tests/no-body-observation.test.mjs`（実行記録 R-10） | 自動 |
| BR-32 | 本番の受入の間の `wrangler tail` に本文・確認リンクの Token・Secret が出ない | REQ-OPS-02 / T-LOG-01（remote） | 未 | HIRANO-731（本番の受入）、HIRANO-779（開発） | 本人 |
| BR-33 | 固定の仮 URL の Web（開発環境）に deploy し、固定URLの受入範囲を確かめた | REQ-RELEASE-01 / T-RELEASE-01 | 済 | [PR #327](https://github.com/dooochi8/minori_v2/pull/327)、`docs/cloudflare-development.md`「2026-12-09 実環境deploy結果」 | 本人 |
| BR-34 | iPhone 実機に Xcode の署名つき build を入れて起動した | REQ-RELEASE-01 / T-RELEASE-01 | 済 | [PR #330](https://github.com/dooochi8/minori_v2/pull/330)、`docs/ios-device-validation.md`「2026-12-09 JSTの確認結果（iPhone実機）」 | 本人 |
| BR-35 | iPhone 実機のアプリから本番構成の API にログインできる | REQ-RELEASE-01 / T-RELEASE-01、REQ-PLAT-01 / T-PLAT-01 | 未 | HIRANO-769 | 本人 |
| BR-36 | Phase 0 証跡表の照合（参照切れ0件、未実施を合格と書いた箇所0件） | REQ-GOV-01 / T-DOC-01 | 済 | `scripts/verify-phase0-evidence.mjs`、`tests/phase0-evidence.test.mjs`（実行記録 R-03） | 自動 |
| BR-37 | Go／No-Go の判定と、判定時点の重大欠陥の件数・実費の記録 | REQ-GOV-01 / T-DOC-01、07 G1 | 対象外 | 判定は本人が行う（HIRANO-774 の対象外）。実費と実 Provider 呼出数は BR-20 で取る | 本人 |

## 2. 07 の外部ベータ前に用意するもの

| ID | 確認すること | 根拠 | 状態 | 証跡・追跡先 | 誰 |
|---|---|---|---|---|---|
| BR-40 | 利用規約・プライバシーポリシーが「仮の文書」でなく、施行日と版を上げて全員に一度だけ再同意してもらう | 07「外部依存の入力台帳」の規約・プライバシー・問い合わせ | 未 | HIRANO-656（本文は [PR #433](https://github.com/dooochi8/minori_v2/pull/433) で載せた。要確認・要記入と専門家の確認が残り）、HIRANO-815（園が AI 事業者と契約する前提の文面） | 本人 |
| BR-41 | ログインなしで開けるサポートのページ（`/support`）と、ログイン・登録・設定からの導線 | 07「外部依存の入力台帳」の問い合わせ、07「ベータ・復旧・サポート」 | 済 | [PR #464](https://github.com/dooochi8/minori_v2/pull/464)、`tests/support-page.test.mjs` | 自動 |
| BR-42 | アプリ内でアカウント削除を依頼・取消できる（共有物も30日後に消す、CR-022） | 07「申請前チェック」の削除、REL-BLOCK-01 | 済 | [PR #430](https://github.com/dooochi8/minori_v2/pull/430)、`apps/api/tests/account-deletion.test.mjs` | 自動 |
| BR-43 | ただ一人の園長も園を閉じてアカウントを削除できる | 07「申請前チェック」の削除 | 未 | HIRANO-739 | inner |
| BR-44 | 外部 AI へ送る前の説明と許可、作成画面の AI の免責 | 07「申請前チェック」の Privacy 説明、Guideline 5.1.2(i) | 済 | [PR #432](https://github.com/dooochi8/minori_v2/pull/432)、`tests/external-ai-consent-gate.test.mjs` | 自動 |
| BR-45 | 退会後の共有物の扱い（REL-BLOCK-01）と Q67 が解決している | 07「申請前チェック」 | 済 | `docs/requirements/v0.7/07-release-migration.md`（2026-12-16 本人決定、CR-022） | 本人 |
| BR-46 | 重大な不具合が出たら、運営画面から園ごとに AI App を止められる | 07「ベータ・復旧・サポート」の機能フラグ | 済 | [PR #417](https://github.com/dooochi8/minori_v2/pull/417)、`apps/api/tests/ops-feature-suspensions.test.mjs` | 自動 |
| BR-47 | 園の AI 利用の上限と、運営が付ける期限つきの一時追加枠 | 07「ベータ・復旧・サポート」の原価・利用制限 | 済 | [PR #439](https://github.com/dooochi8/minori_v2/pull/439)、`apps/api/tests/ops-quota-grants.test.mjs` | 自動 |
| BR-48 | 最初のリリースの15機能（01 の REQ-APP-02）が本番の実 Provider で使える | 07「ベータ・復旧・サポート」の15機能すべての実利用 | 未 | HIRANO-835（増やした9つの実装）、HIRANO-842（発達特性サポート。公開前の追加の検証の方法は未定）、HIRANO-610、HIRANO-808（園ごとの API キー）、HIRANO-814（園ごとの停止の線） | inner |
| BR-49 | 週次利用園数と成果物の再利用率を本文なしで計測する（KPI） | 07「ベータ・復旧・サポート」の KPI 計測 | 済 | [PR #431](https://github.com/dooochi8/minori_v2/pull/431)、`apps/api/tests/artifact-usage-kpi.test.mjs` | 自動 |
| BR-50 | AI の結果を評価でき、本文の提供は別の同意にする（構造化フィードバック） | 07「ベータ・復旧・サポート」のフィードバック | 済 | [PR #428](https://github.com/dooochi8/minori_v2/pull/428)、`apps/api/tests/feedback.test.mjs` | 自動 |
| BR-51 | 対応端末・ブラウザの表と、iPhone の Safari 相当（WebKit）での主要フロー | 07「ベータ・復旧・サポート」の対応端末での主要操作 | 済 | [PR #469](https://github.com/dooochi8/minori_v2/pull/469)、`docs/release-matrix.md`（CI の Browser matrix で WebKit の iPhone・iPad と Android の Chrome 相当が成功。実機の行は BR-01） | 自動 |
| BR-52 | 園の職員に確認メールと招待メールが届く（独自ドメインを Resend で検証） | 07「外部依存の入力台帳」のメール Provider・確認済み送信元 | 未 | HIRANO-625 | 本人 |
| BR-53 | 開発環境で RPO24h／RTO48h の復旧演習をした（R2 をバックアップから戻す経路は、主のオブジェクトが消えていなかったため通っていない） | 07「ベータ・復旧・サポート」の復旧目標、T-RECOVERY-01 | 済 | [PR #426](https://github.com/dooochi8/minori_v2/pull/426)、`docs/recovery.md` | 本人 |
| BR-54 | 本番の R2 バックアップを毎日自動で写し、写した件数を記録する（今は手動の手順だけ） | 07「ベータ・復旧・サポート」の RPO24h | 未 | HIRANO-783（`docs/recovery.md`「R2 のバックアップ」） | inner |
| BR-55 | 本番の 5xx の増加・定期処理の失敗・ヘルスチェックの失敗に気付ける | 07「ベータ・復旧・サポート」の重大障害24h の初動 | 未 | HIRANO-771。知らせる条件・設定の手順・試し方は `docs/monitoring.md`、条件の SQL の試験は `apps/api/tests/monitoring.test.mjs`。開発環境での到達の確認と本番の設定が残り | 本人 |
| BR-56 | メール確認と招待のリンクから iOS アプリに戻れる（Universal Links） | 07「Webの仮URL」の Associated Domains | 未 | HIRANO-775 | inner |
| BR-57 | API と合わなくなった古い版の iOS アプリに更新を促す | 07「ベータ・復旧・サポート」の対応端末での主要操作 | 未 | HIRANO-773 | inner |
| BR-58 | 本番の R2 バックアップを [復旧手順](recovery.md) で1回写し、バックアップ用バケットに8日の期限が付いている | 07「ベータ・復旧・サポート」の RPO24h | 未 | HIRANO-731 | 本人 |
| BR-59 | 復旧で D1 を戻すあいだ、書き込みを止めて利用者に知らせる（止める仕組みと試験は `apps/api/tests/maintenance-mode.test.mjs`。開発環境の演習で止める・戻すをまだ通していない） | 07「ベータ・復旧・サポート」の RTO48h | 未 | HIRANO-784（`docs/recovery.md`「止める・戻す」） | 本人 |
| BR-39 | 画像（nurie・illust）の生成が終わったら Push で知らせる | 07 G2 の画像完了通知、REQ-NOTIFY-01 / T-PUSH-01 | 未 | HIRANO-640 | inner |

## 3. TestFlight 外部配布の提出の前提（HIRANO-732）

前提のうち、アカウント削除は BR-42、外部 AI の説明は BR-44、本番の AI は BR-48、規約は BR-40、本番環境は 4章、職員へのメールは BR-52 にある。ここには 732 だけの行を書く。

| ID | 確認すること | 根拠 | 状態 | 証跡・追跡先 | 誰 |
|---|---|---|---|---|---|
| BR-60 | アプリのアイコン、Privacy manifest（`PrivacyInfo.xcprivacy`）、暗号化の申告 | HIRANO-732、REQ-RELEASE-01 / T-RELEASE-01 | 済 | [PR #434](https://github.com/dooochi8/minori_v2/pull/434)、`tests/ios-release-readiness.test.mjs` | 自動 |
| BR-61 | 外部テスターの審査に出す情報（説明・テストしてほしいこと・審査メモ）とデモ環境の手順 | HIRANO-732 | 済 | [PR #434](https://github.com/dooochi8/minori_v2/pull/434)、`docs/testflight-external.md` | 本人 |
| BR-62 | iOS の認証方式が本番構成で動く（`capacitor://localhost` から別オリジンの API へのログイン） | HIRANO-732、HIRANO-393、REQ-AUTH-02 / T-AUTH-02 | 未 | HIRANO-769 | inner |
| BR-63 | 外部配布できる種別（App Store Connect、Release 構成）の build が App Store Connect で処理済みになる | HIRANO-732、07「Apple配布の違い」 | 未 | HIRANO-732 | 本人 |
| BR-64 | 本番に審査用デモ園と職員のアカウントを作る（合成データ、owner は本人の別アカウント） | HIRANO-732 | 未 | HIRANO-732 | 本人 |
| BR-65 | 外部テスターの審査に通り、外部テスター1人以上がインストールできた記録 | HIRANO-732、07「Apple配布の違い」 | 未 | HIRANO-732 | 本人 |
| BR-66 | iOS アプリを TestFlight の内部配布でインストール・更新できた記録 | 07 G2 の内部 TestFlight、REQ-RELEASE-01 / T-RELEASE-01 | 未 | HIRANO-641 | 本人 |

## 4. 本番環境の受入（HIRANO-731）

[リリースとロールバック](release.md)の「本番の作成と初回 deploy」と「本番の受入」の表を、本人の行にしたもの。期待値の正本は release.md で、ここでは書き換えない。

| ID | 確認すること | 根拠 | 状態 | 証跡・追跡先 | 誰 |
|---|---|---|---|---|---|
| BR-70 | 本番の D1・R2・バックアップ R2 を開発と別の名前・ID で作り、`AUTH_SECRET` を入れた | HIRANO-731、07「外部依存の入力台帳」 | 済 | HIRANO-731 のコメント（2026-12-17 11:44 JST、本人の Mac で実施） | 本人 |
| BR-71 | 本番 D1 に未適用の migration（0036 以降）を当て、`RESEND_API_KEY`（本番用の別の key）を入れ、`preflight`・`dry-run`・`deploy` を通す。`secret list` が名前と型だけを返す | HIRANO-731 | 未 | HIRANO-731 | 本人 |
| BR-72 | `/`・SPA のルート・`/api/health` が 200、存在しない `/api/*` と AASA が 404、`/ai/shared-form` が「ページが見つからない」表示 | HIRANO-731、REQ-RELEASE-01 / T-RELEASE-01 | 未 | HIRANO-731 | 本人 |
| BR-73 | 登録→確認メール→ログイン（メールのリンクが本番の固定URL） | HIRANO-731、REQ-AUTH-01 / T-AUTH-01 | 未 | HIRANO-731 | 本人 |
| BR-74 | 運営 CLI で本人を owner にした園を作り、ホームに出る | HIRANO-731、REQ-ORG-01 / T-ORG-01 | 未 | HIRANO-731 | 本人 |
| BR-75 | 本番の AI 受付が準備中として拒否され、Run とクレジットの予約が作られない | HIRANO-731 | 未 | HIRANO-731（受付が通るのは HIRANO-610） | 本人 |
| BR-76 | 本番で登録した利用者が開発 D1 に無く、開発の利用者で本番にログインできない | HIRANO-731 | 未 | HIRANO-731 | 本人 |
| BR-77 | 2回目の本番 deploy の後に、1つ前の `web-prod-*` タグの version へ rollback して戻せることを1回確かめる（rollback ではタグを打たない） | HIRANO-731、HIRANO-719 | 未 | HIRANO-731（開発での rollback の確認は HIRANO-719） | 本人 |
| BR-78 | 本番の受入（BR-72〜BR-76、BR-32）が済んだら、作業ツリーの置換を戻し、deploy した HEAD に `web-prod-YYYYMMDD-N` の注釈付きタグを打って push する | HIRANO-731 | 未 | HIRANO-731 | 本人 |

## 本人が確かめる手順

どの手順も、日時（JST）・HEAD のコミット・結果を追跡先のイシューに書き、ID・メールアドレス・Secret の値は書かない。終わったら行の状態を `済` にし、証跡に記録先（PR・リポジトリのファイル、または「HIRANO-N のコメント（日付 JST）」）を書いて `node scripts/verify-beta-readiness.mjs` を通す。本番の Wrangler の操作は、[リリースとロールバック](release.md)の「本番の作成と初回 deploy」手順4の置換（`account_id`・`database_id`・`AUTH_TRUSTED_ORIGIN`）をした作業ツリーで行い、終わったら手順10で戻す。

### BR-01

1. HIRANO-772・HIRANO-769・HIRANO-610 が Done になってから行う。
2. Web（Chrome と iPhone の Safari）、iPhone 実機、iPad 実機のそれぞれで、本番の固定URLにログインする。
3. 園を選び、mail で1回生成して結果を開く。
4. ログアウトする。
5. 4つの端末で全部通ったか、途中で契約にない応答（想定外の status や画面）が出たかを HIRANO-772 に書き、HIRANO-769 と HIRANO-610 にはそのコメントへのリンクを書く。

### BR-04

1. HIRANO-778 が Done になってから、iPhone 実機のアプリで作成画面に文を入れたままにする。
2. 設定からログアウトし、同じ端末で別のアカウントでログインして、作成画面に前の文が出ないことを見る。
3. 前のアカウントに戻し、文を入れたまま別の端末から全端末ログアウトで Session を失効させ、アプリを開き直して文が残らないことを見る。
4. 結果を HIRANO-778 に書く。

### BR-06

1. HIRANO-625 で独自ドメインの送信元が使えるようになってから行う（それまでは Resend に登録した1つのアドレスにしか届かず、20回の登録ができない）。
2. HIRANO-626 の手順で、本番または開発の固定URLで登録→確認メールのリンク→ログイン→ログアウトを20回行う。
3. 20回のうち成功した回数と、失敗した回の画面と時刻を HIRANO-626 に書く。

### BR-07

1. HIRANO-769 が Done になってから、iPhone 実機のアプリでログイン→アプリを終了して再起動→ログインが続いていることを見る→ログアウト、を20回行う。
2. HIRANO-769 に書かれた確かめ方で、Token が JS の保存先・ログ・URL に無いことを見る。
3. 成功回数と、Token が見つかった場所（無ければ0件）を HIRANO-769 に書く。

### BR-09

1. HIRANO-625 で独自ドメインの送信元が使えるようになってから、HIRANO-781 の手順で行う。
2. 本人の園から別のアドレスへ招待を送り、受け手のアドレスで登録→確認→元の招待の受け入れまでを20回行う。
3. 成功回数と、別の園や別のアカウントで入れてしまった回（あれば）を HIRANO-781 に書く。

### BR-16

1. BR-09 と同じ環境で、HIRANO-781 にある条件（再送前後の両リンク、取消、同時 accept、別メール、既参加など）を1つずつ1回以上試す。
2. 条件ごとに、参加できてしまった回があったかを HIRANO-781 に書く。

### BR-32

1. BR-72〜BR-76 の受入をする間、別のターミナルで `pnpm --filter @minori/api exec wrangler tail --config wrangler.production.jsonc --env production` を流しておく。
2. 終わったら出力を検索し、メール本文・確認リンクのトークン・Secret の値・ファイル名が無いことを見る。
3. 見つかった件数（無ければ0件）を HIRANO-731 に書く。出力は Linear に貼らない。

### BR-35

1. HIRANO-769 が Done になってから、iPhone 実機に本番構成の build を入れる。
2. 本番の固定URLのアカウントでログインし、ホームが出ることを見る。
3. 結果と build 番号を HIRANO-769 に書く。

### BR-37

1. この表の `未` が外部ベータに要らないものだけになったら、Go／No-Go を決める。
2. 決めた日時・判定・既知の重大欠陥の件数・実費を Linear に記録する（記録先のイシューは判定のときに起票する）。

### BR-40

1. HIRANO-656 に残っている【要確認】【要記入】を Notion の下書きで埋め、専門家の確認を受ける。園が AI 事業者と契約する形（HIRANO-815）では、次も確かめてもらう。
   - 園が契約した事業者へ運営者が入力を送るとき、個人情報の委託・第三者提供・外国の事業者への提供のどれに当たるか。園と運営者のどちらが何を説明し、同意を取るか。
   - 預かった API キーが漏れて園に料金がかかったとき、運営者の責任の上限（規約第16条の1万円）で足りるか。
   - 園の見積もりの額と実際の請求額が違ったときの扱い（規約第10条）。
   - 園が自分のキーを運営者に預けて使わせることが、Anthropic と Google の利用規約で認められるか（規約第11条は、園に事業者の規約を守るよう求めている）。両社の規約はまだ確かめていない。
   - 園と運営者の間に、規約とは別の契約（個人情報の取り扱いの委託など）が要るか。
2. 施行日（外部ベータの開始日）を決め、利用規約とプライバシーポリシーの版を上げる作業を作業スレッドに頼む。
3. 本番で一度ログインし、再同意の画面が1回だけ出ることを見る。

### BR-52

1. HIRANO-625 で独自ドメインを登録し、Resend でドメインを検証する。
2. 本番の送信元をそのドメインのアドレスに変える作業を作業スレッドに頼む。
3. Resend に登録していない本人の別アドレスで本番に登録し、確認メールが届くことを見る。

### BR-55

1. [本番の障害に気付く](monitoring.md)の「設定する」を開発環境で行い、「試す（開発環境）」の表の MON-1〜4 と MON-6 を1つずつ試す。
2. メールが届いた時刻と条件を HIRANO-771 に書く。届かないもの、Monitor に Workers Logs が出ないときは、そこで止めて同じイシューに書く。
3. BR-71 の後、毎時の定期処理が本番で1回動いてから、同じ「設定する」を本番の Worker と固定URLで行う。入れた日時と MON の番号を HIRANO-771 に書く。

### BR-58

1. 本番の deploy（BR-71）の後に行う。[復旧手順](recovery.md)の `W` を `--config wrangler.production.jsonc --env production` に読み替える。
2. `W d1 export minori-v2-prod --remote --output $D/backup.sql` で本番 D1 を書き出す（`$D` はリポジトリの外）。
3. 同じ文書の「R2 のバックアップ」どおり、キー一覧を出して `minori-v2-prod-files` から `minori-v2-prod-files-backup` へ写す。
4. `W r2 bucket lifecycle list minori-v2-prod-files-backup` で expire-8d があることを見る。
5. 写した件数を HIRANO-731 に書き（キーや本文は書かない）、`$D` を消す。

### BR-59

1. HIRANO-784 の PR がマージされたら、本人の Mac で開発環境へ deploy する（[Cloudflare開発環境](cloudflare-development.md)の deploy 手順）。
2. [復旧手順](recovery.md)の「演習の手順」の順で、「アプリを止める」と「アプリを戻す」を含めて1回通す。
3. 止めているあいだに、同じ文書の「止める・戻す」の確かめ方の2行が `200` と `503`・`minori-maintenance: closed` になること、ブラウザで固定 URL を開くとメンテナンスの画面が出ることを見る。戻したあとは2行目が 503 にならないことを見る。
4. 止めた時刻・戻した時刻と各時点を、同じ文書の「演習の記録」と HIRANO-784 に書く。

### BR-63

1. iPhone・iPad のアプリに API キーの登録欄が出ない（HIRANO-831）build にする。理由は[TestFlight の外部配布](testflight-external.md)の「アプリ内の API キーの登録と審査の決まり」。
2. HIRANO-769・HIRANO-610・HIRANO-656・HIRANO-625 と 4章が済んでから、[TestFlight の外部配布](testflight-external.md)の「Build の種別」どおり Release 構成で Archive し、Distribute App → App Store Connect で upload する。
3. App Store Connect の TestFlight タブで処理済みになり、輸出コンプライアンスの質問が出ないことを見る。
4. build 番号を HIRANO-732 に書き、`ios-<版>-<build番号>` のタグを [リリースとロールバック](release.md)の手順で打つ。

### BR-64

1. HIRANO-625（それまで手順4の招待メールが職員用のアドレスに届かない）、[リリースとロールバック](release.md)の「園の API キーの登録を開く」、HIRANO-610（それまで手順6のキーを登録できず、手順7の成果物も作れない）の後に行う。
2. [TestFlight の外部配布](testflight-external.md)の「審査用のデモ環境を作る」手順1〜8を本番で行う。
3. パスワードは App Store Connect にだけ入れ、作ったことを HIRANO-732 に書く。

### BR-65

1. App Store Connect で外部テスターのグループを園ごとに作り、BR-63 の build を足してテスト情報を入れて審査に出す。
2. 通ったら職員1人以上を招待し、インストールできたことを確かめる。
3. [TestFlight の外部配布](testflight-external.md)の「完了の記録」の項目を HIRANO-732 に書く。

### BR-66

1. [TestFlight の内部配布](testflight-internal.md)の「Build を作って upload する」と「インストールと更新を確かめる」を行う。
2. 同じ文書の「完了の記録」の項目を HIRANO-641 に書く。

### BR-71

1. `git fetch origin` のあと、`git rev-parse HEAD` が `git rev-parse origin/main` と一致し、`git status --porcelain` が空であることを確かめる（[リリースとロールバック](release.md)「本番の作成と初回 deploy」手順1）。
2. 同じ節の手順4で `apps/api/wrangler.production.jsonc` の3行を置換する。
3. 同じ文書の「deploy前のmigrationの確認」の手順1〜4で、本番 D1 に未適用の migration（0036 以降）を当てて履歴を読み戻す。
4. 「Secret の置き場と入れ方」で `RESEND_API_KEY` を入れ、`secret list` が `AUTH_SECRET` と `RESEND_API_KEY` の名前と型（`secret_text`）だけを返すことを見る。
5. 「本番の作成と初回 deploy」手順7・8で `preflight --env production`・`dry-run --env production`・`deploy --env production` を実行し、version-id を控える。
6. 結果を HIRANO-731 に書く（version-id は書いてよい、ID・Secret の値は書かない）。

### BR-72

1. `curl -s -o /dev/null -w '%{http_code} %{content_type}\n'` で、本番の固定URLの `/` と `/settings` が `200 text/html` を返すことを見る。
2. 同じコマンドで `/api/health` が 200 と `application/json` で始まる content-type を返し、`curl -s` の本文が JSON であることを見る。
3. 同じコマンドで `/api/does-not-exist` と `/.well-known/apple-app-site-association` が 404 を返すことを見る。
4. ブラウザで `/ai/shared-form` を開き、「ページが見つからない」表示になることを見る。

### BR-73

1. 本番の固定URLで、Resend に登録したアドレスで登録する。
2. 届いた確認メールのリンクの URL が本番の固定URLであることを見てから開き、ログインする。

### BR-74

1. `operation_id=$(node -e 'console.log(crypto.randomUUID())')` で操作IDを作る。
2. `node scripts/bootstrap-owner.mjs --remote --config apps/api/wrangler.production.jsonc --env production --name "<園名>" --email "<BR-73 のアドレス>" --operation-id "$operation_id"` を実行し、表示された対象が `minori-v2-prod` であることを見る（ここでは書き込まない）。
3. 同じコマンドに `--confirm-database minori-v2-prod` を足して実行し直す。
4. [最初の園と owner を作る運営 CLI](owner-bootstrap.md)の「remote D1（本人が実行する）」の読み戻し（`audit_logs` の `membership.owner_bootstrapped`）を本番の config で行う。
5. BR-73 のアカウントでログインし直し、作った園がホームに出ることを見る。

### BR-75

1. `pnpm --filter @minori/api exec wrangler d1 execute minori-v2-prod --config wrangler.production.jsonc --env production --remote --json --command "SELECT (SELECT count(*) FROM ai_runs) AS runs, (SELECT count(*) FROM quota_reservations) AS reservations"` で件数を控える。
2. BR-74 の園で mail の作成画面を開いて生成を押し、「準備中」として受け付けられないことを見る。
3. 手順1のコマンドをもう一度実行し、2つの件数が増えていないことを見る。

### BR-76

1. 開発の固定URLで、BR-73 のアドレスでログインできない（登録が無い）ことを見る。
2. 開発で使っているアカウントで本番にログインできないことを見る。

### BR-77

1. 2回目の本番 deploy（BR-71 の手順をもう一度）と、そのタグ（BR-78）の後に行う。空の Worker の version には戻さない。
2. `git tag -n9 'web-prod-*'` で1つ前のタグのメッセージから version-id を取り、[リリースとロールバック](release.md)の「本番の rollback」で戻す。
3. `/api/health` が 200 を返すことを見て、同じ手順で最新の version に戻す。
4. 戻した先と理由を HIRANO-731 に書く。rollback ではタグを打たない。

### BR-78

1. `git checkout -- :/apps/api/wrangler.production.jsonc` で置換を戻し、`git status --porcelain` が空であることを見る。
2. [リリースとロールバック](release.md)「本番の作成と初回 deploy」手順10どおり、BR-71 の手順1の HEAD に `git tag -a web-prod-YYYYMMDD-N -m "Web deploy（Cloudflare の version-id: <id>、記録: HIRANO-731）" <HEAD>` を打ち、`git push origin <タグ名>` で push する。
3. タグ名を HIRANO-731 に書く。

## 実行記録

クラウドの作業環境（Node 24.24.0、pnpm 11.19.0）で、R-01〜R-16 は 2026-12-18 午前（JST、10:51 に終了）に main `1fc28e792f2ae7ab56908c6d45a9daa61c902e9d` で、R-17〜R-19 は 11:02 JST にこの PR のブランチ（main `afc67de` を取り込んだ `df48c27`）で、 `pnpm typegen`・`tsc -b`・`pnpm --filter @minori/api build:test-workers` をしてから `node --test --test-reporter=tap <ファイル>` で回した。すべて local・合成データ・mock で、remote・実機・実 Provider・実メールは含まない。開発環境の固定URLは作業環境のネットワーク設定で拒否されたので、remote の行はこの作業では確かめていない（BR-24 へ回した）。

| 記録 | 対象 | 実行したファイル | 結果 |
|---|---|---|---|
| R-01 | T-OFF-01 | `tests/offline-draft-domain.test.mjs`、`tests/offline-draft-indexeddb.test.mjs`、`tests/offline-draft-property.test.mjs`、`tests/offline-lifecycle.test.mjs` | 78件中78件成功 |
| R-02 | T-TENANT-01 | `tests/tenancy-domain.test.mjs` | 39件中39件成功 |
| R-03 | T-DOC-01 | `tests/phase0-evidence.test.mjs` と `node scripts/verify-phase0-evidence.mjs` | 8件中8件成功、照合は ok（26件、partial 22・未実施 4） |
| R-04 | T-LINK-01 | `apps/api/tests/link-return.test.mjs` | 1件中1件成功（20回のくり返しを含む） |
| R-05 | T-TENANT-01 | `apps/api/tests/tenant-isolation.test.mjs`、`apps/api/tests/tenancy-router.test.mjs`、`apps/api/tests/tenancy-auth-integration.test.mjs`、`apps/api/tests/tenant-db.test.mjs` | 50件中50件成功 |
| R-06 | T-AUTH-03 | `apps/api/tests/session.test.mjs` | 14件中14件成功 |
| R-07 | T-ORG-01 | `apps/api/tests/organization-applications.test.mjs`、`apps/api/tests/owner-bootstrap.test.mjs` | 35件中35件成功 |
| R-08 | T-ROLE-01・T-MEMBER-01 | `apps/api/tests/membership-router.test.mjs`、`apps/api/tests/service-auth-integration.test.mjs` | 47件中47件成功 |
| R-09 | T-INVITE-01 | `apps/api/tests/invitation-property.test.mjs`、`apps/api/tests/invitation-router.test.mjs` | 13件中13件成功 |
| R-10 | T-LOG-01 | `apps/api/tests/no-body-observation.test.mjs` | 239件中239件成功 |
| R-11 | T-CONSENT-01 | `apps/api/tests/consent.test.mjs` | 7件中7件成功 |
| R-12 | T-AI-01・T-RETRY-01・T-DISPATCH-01・T-IDEM-01 | `apps/api/tests/ai-dispatch-worker.test.mjs`、`apps/api/tests/ai-persistence.test.mjs`、`apps/api/tests/ai-acceptance-router.test.mjs`、`apps/api/tests/ai-worker-runtime.test.mjs` | 91件中91件成功 |
| R-13 | T-COST-01・T-COST-02 | `apps/api/tests/usage-repository.test.mjs`、`apps/api/tests/usage-reconciliation.test.mjs` | 30件中30件成功 |
| R-14 | T-FILE-01・T-SAFE-02・T-IDEM-01 | `apps/api/tests/files-storage.test.mjs`、`apps/api/tests/files-router.test.mjs`、`apps/api/tests/files-presigned-upload.test.mjs`、`apps/api/tests/files-idempotency.test.mjs`、`apps/api/tests/files-lifecycle.test.mjs` | 58件中58件成功 |
| R-15 | T-AUTH-01 | `apps/api/tests/registration.test.mjs` | 18件中18件成功 |
| R-16 | T-DB-01 | `packages/db/tests/migrations.test.mjs` | 23件中23件成功 |
| R-17 | T-DIFY-01 | `tests/dify-removed.test.mjs`（`apps` と `packages` の Git 管理下のソース・設定から、前後が英字でない `dify` を探す。`identify` の部分一致は拾わない） | 2件中2件成功、該当0件（main `df48c27`、11:02 JST） |
| R-18 | T-RETRY-01 | `tests/ai-run-domain.test.mjs` | 33件中33件成功（main `df48c27`、11:02 JST） |
| R-19 | 07 の問い合わせ | `tests/support-page.test.mjs` | 9件中9件成功（main `df48c27`、11:02 JST、`tsc -b` の後） |
| R-20 | T-SAFE-02 | `tests/t-safe-02.test.mjs`（`docs/verification/t-safe-02-fixtures.md` の表を全行照合） | 1件中1件成功、照合50件・不一致0件（2026-12-21 JST、[PR #485](https://github.com/dooochi8/minori_v2/pull/485) のブランチ、`tsc -b` の後）。実装を11通りに壊すと、どれも1件以上の不一致で落ちることも確かめた（PR 本文） |
| R-21 | T-STREAM-01（Web の7パターン） | `node scripts/sse-recovery.mjs`（`docs/verification/t-stream-01-sse-recovery.md`。ローカルの合成モード、固定 URL ではない） | 7パターン×10回で自動の復元0回（0.0%）、再取得ボタン1回で70回、対照10回中10回、切断が効かなかった回・再実行・余分な Run は0件（2026-12-27 JST、HEAD `df2dbda`）。直した後の値は R-22 |
| R-22 | T-STREAM-01（Web の7パターン、HIRANO-804 の修正の後） | `node scripts/sse-recovery.mjs`（R-21 と同じローカルの合成モード、固定 URL ではない） | 7パターン×10回で自動の復元70回（100.0%）、対照10回中10回、切断が効かなかった回・試行のエラー・再実行・余分な Run・cursor の不一致は0件。`--release-delay-ms 3000` の対照も10回中10回（2026-12-27 JST、HEAD `b9aba34`）。iOS の2パターンと固定 URL が残るので BR-25 は未のまま |

## Phase 0 証跡表との関係

[Phase 0 証跡対応表](verification/phase0/README.md)（`evidence-matrix.json`）は、2026-09-28 の基点 commit に固定した記録で、照合スクリプトが基点より後の PR・commit を証跡に入れることを拒む。この表は、その後の PR と本番の作業を含めて「外部ベータの前に何が残っているか」を追う別の表にした。

- 26件の Test ID の一覧は、どちらも 08 から同じ関数（`scripts/verify-phase0-evidence.mjs` の `phase0AcceptanceTests`）で読む。08 に Test ID が増えれば、この表の照合も落ちる。
- 証跡表の状態（partial・未実施）は書き換えない。Go／No-Go を記録するときに、この表の `済` の行を証跡表へ写し、基点 commit を新しくするかは、そのときに決める（案は HIRANO-774 の PR の本文）。
