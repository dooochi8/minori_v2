# 11 要件追跡表

Mustは記載Phaseの完了条件。Shouldは不足時の影響と受容を記録。Couldは後回し可能。P0→P1はPoCと本実装の両段階で確認する。本表は追跡索引で、動作規則の正本はリンク先。テスト結果はすべて未実施。

| ID | 優先度 | Phase | 内容 | 受入条件 | Test ID | 正本 |
|---|---|---|---|---|---|---|
| REQ-APP-01 | Must | P1 | 独立AI App | カードから専用画面へ遷移し別Appの入力・履歴が混在しない | T-APP-01 | [01-product-requirements.md](01-product-requirements.md) |
| REQ-APP-02 | Must | P1 | 最初のリリースの範囲 | 最初のリリース（初回外部ベータ）は01のREQ-APP-02の15機能（HIRANO-835、2026-12-28 本人決定）。準備中Appは実行不可 | T-APP-02 | [01-product-requirements.md](01-product-requirements.md) |
| REQ-APP-03 | Must | P1 | 画面基準・操作性 | Safe Area・拡大文字・入力・結果の操作を対象端末で確認 | T-UI-01 | [01-product-requirements.md](01-product-requirements.md) |
| REQ-APP-04 | Must | P1 | 下書き／人の確認 | 外部へ自動送信・提出する経路がない | T-SAFE-01 | [01-product-requirements.md](01-product-requirements.md) |
| REQ-PLAT-01 | Must | P0→P1 | Web／iOS共通 | 同じ契約で対象Web（スマホのブラウザを含む）とiPhone・iPadが操作可能。Androidアプリは後回し | T-PLAT-01 | [01-product-requirements.md](01-product-requirements.md) |
| REQ-PLAT-02 | Must | P0→P1 | オフライン限定 | 添付を端末永続保存せず、ログアウト・失効・切替で消去し、元の園へ安全に再送 | T-OFF-01 | [06-security-privacy.md](06-security-privacy.md) |
| REQ-AUTH-01 | Must | P0 | 登録・確認 | 未確認通常ログイン不可、確認済み20回中20回の正常系成功 | T-AUTH-01 | [06-security-privacy.md](06-security-privacy.md) |
| REQ-AUTH-02 | Must | P0 | iOS認証比較 | iOS正常系20回中20回。長期TokenのJS永続ストレージ・ログ・URL・解析イベント・crash reportへの保存0件 | T-AUTH-02 | [02-architecture-decisions/ADR-050-ios-auth.md](02-architecture-decisions/ADR-050-ios-auth.md) |
| REQ-AUTH-03 | Must | P0 | リンク復帰 | 招待→登録→確認→元招待が20回中19回以上成功、認可迂回0 | T-LINK-01 | [02-architecture-decisions/ADR-050-ios-auth.md](02-architecture-decisions/ADR-050-ios-auth.md) |
| REQ-AUTH-04 | Must | P0→P1 | 期限・再認証 | 絶対30日／未使用14日境界と重要操作をFake clockでも検証 | T-AUTH-03 | [06-security-privacy.md](06-security-privacy.md) |
| REQ-AUTH-05 | Must | P1→有料前 | 2FA段階導入 | ベータ任意、有料owner・admin必須、回復・失効も確認 | T-AUTH-04 | [06-security-privacy.md](06-security-privacy.md) |
| REQ-ORG-01 | Must | P0最小→P1 | 招待制・園承認 | 監査付き運営CLIで最初のownerを作る。未承認園はAI不可 | T-ORG-01 | [01-product-requirements.md](01-product-requirements.md) |
| REQ-ORG-02 | Must | P0 | 園分離 | 他園IDの列挙・差替え・同時切替による越境取得0 | T-TENANT-01 | [03-data-architecture.md](03-data-architecture.md) |
| REQ-ORG-03 | Must | P0→P1 | ロール | 最後のowner喪失・自己昇格・adminのowner付与0、保持期間の変更はownerのみ、個人本文は管理Roleでも不可 | T-ROLE-01 | [01-product-requirements.md](01-product-requirements.md) |
| REQ-ORG-04 | Must | P0 | メール指定招待 | 7日、再送は旧Token失効、期限切れは同一レコードをpendingへ戻す。revokedとacceptedは再発行しない。二重参加0、別メールは拒否 | T-INVITE-01 | [03-data-architecture.md](03-data-architecture.md) |
| REQ-ORG-05 | Must | P0→P1 | 所属イベント | 退園即時アクセス停止、保持中履歴のみ再入園復元 | T-MEMBER-01 | [03-data-architecture.md](03-data-architecture.md) |
| REQ-CONTENT-01 | Must | P1 | 本人履歴 | 園・機能・期間で絞込み、本人以外は拒否 | T-HISTORY-01 | [01-product-requirements.md](01-product-requirements.md) |
| REQ-CONTENT-02 | Must | P1 | 編集版20 | 原文不変、明示保存20版、競合を黙って上書きしない | T-DRAFT-01 | [03-data-architecture.md](03-data-architecture.md) |
| REQ-CONTENT-03 | Must | P1 | 共有snapshot | 元Draft更新・削除と寿命を分離、対象者だけ閲覧可能 | T-SHARE-01 | [03-data-architecture.md](03-data-architecture.md) |
| REQ-CONTENT-04 | Must | P1 | 共有解除・退会 | 解除は即時、Q67はREL-BLOCK-01解決まで適合未確定 | T-SHARE-02 | [06-security-privacy.md](06-security-privacy.md) |
| REQ-FILE-01 | Must | P0→P1 | 安全アップロード | R2通常環境95%以上、MIME／容量／他園／孤児清掃も検証 | T-FILE-01 | [06-security-privacy.md](06-security-privacy.md) |
| REQ-AI-01 | Must | P0→P1 | Dify撤去 | 通常v2実行時にDify通信・Secret依存0 | T-DIFY-01 | [05-ai-feature-specs/dify-inventory.md](05-ai-feature-specs/dify-inventory.md) |
| REQ-AI-02 | Must | P0→P1 | Provider抽象化 | CapabilitiesとSchemaを満たすAdapterで実行、秘密値漏えい0 | T-AI-01 | [05-ai-feature-specs/README.md](05-ai-feature-specs/README.md) |
| REQ-AI-03 | Must | P1 | 検索モード | OFF呼出0、ON失敗明示、実際の引用保存 | T-SEARCH-01 | [05-ai-feature-specs/README.md](05-ai-feature-specs/README.md) |
| REQ-AI-04 | Must | P0→P1 | 限定昇格 | 内部昇格最大1回。refusedはoutcomeで識別し再実行しない。受付不明の無条件再送0 | T-RETRY-01 | [05-ai-feature-specs/README.md](05-ai-feature-specs/README.md) |
| REQ-AI-05 | Must | P1 | 園ごとの API キー | 園Aの実行が園Bのキーで送られること0、キーの値の露出0、owner以外による変更0 | T-KEY-01 | [02-architecture-decisions/ADR-054-organization-ai-keys.md](02-architecture-decisions/ADR-054-organization-ai-keys.md) |
| REQ-COST-01 | Must | P0→P1 | 台帳と利用枠 | 予約・精算・返却・実費照合の不一致0 | T-COST-01 | [03-data-architecture.md](03-data-architecture.md) |
| REQ-COST-02 | Must | P1 | 将来課金準備 | 決済なしでも園プラン・クレジットを設定できる | T-PLAN-01 | [01-product-requirements.md](01-product-requirements.md) |
| REQ-COST-03 | Must | P0 | 同時予約 | 並行実行・月跨ぎ・重複精算で二重消費0 | T-COST-02 | [03-data-architecture.md](03-data-architecture.md) |
| REQ-API-01 | Must | P0 | turn／Run契約 | 同じ操作Keyは同一Run、異なるpayloadは409 | T-IDEM-01 | [04-api-contract.yaml](04-api-contract.yaml) |
| REQ-API-02 | Must | P0→P1 | SSE復旧 | SSEの9パターンを各10回（※提案値）し最終結果95%以上復元、GETでAI再実行0。終端後のGETでRun.outcomeを取得。断片の完全再現はT-STREAM-02 | T-STREAM-01 | [02-architecture-decisions/ADR-052-ai-execution-cost.md](02-architecture-decisions/ADR-052-ai-execution-cost.md) |
| REQ-API-03 | Must | P0 | 永続受付 | 202後にdispatchが消失しない、クラッシュから状態照合 | T-DISPATCH-01 | [02-architecture-decisions/ADR-052-ai-execution-cost.md](02-architecture-decisions/ADR-052-ai-execution-cost.md) |
| REQ-DATA-01 | Must | P0 | Migration正本 | 空DB再現、更新・途中失敗・復旧を実証 | T-DB-01 | [02-architecture-decisions/ADR-051-migrations.md](02-architecture-decisions/ADR-051-migrations.md) |
| REQ-PRIV-01 | Must | P0基盤→P1 | 同意とサポート | P0は規約・プライバシー同意の記録と撤回。サポート閲覧はP1で、非共有会話は本人のみ承認 | T-CONSENT-01 | [06-security-privacy.md](06-security-privacy.md) |
| REQ-PRIV-02 | Must | P1 | 保持変更 | ownerのみが変更できる。7日警告・既存適用・削除済み非復活・短期音声例外を確認 | T-RETENTION-01 | [06-security-privacy.md](06-security-privacy.md) |
| REQ-PRIV-03 | Must | P1 | 削除とBackup | 即時非公開、30日取消、媒体別削除、復旧時tombstone再適用 | T-DELETE-01 | [06-security-privacy.md](06-security-privacy.md) |
| REQ-PRIV-04 | Must | P1 | 本文提供同意 | 低評価のみで本文は送らず対象snapshotを確認 | T-FEEDBACK-01 | [06-security-privacy.md](06-security-privacy.md) |
| REQ-SAFE-01 | Must | P0→P1 | AI・添付安全 | 危険入力、Raw HTML、SSRF、PII警告のFixtureを実行 | T-SAFE-02 | [06-security-privacy.md](06-security-privacy.md) |
| REQ-OPS-01 | Must | P1 | 管理機能限定 | 運営が本番Promptを直接変更・全本文閲覧できない | T-OPS-01 | [01-product-requirements.md](01-product-requirements.md) |
| REQ-OPS-02 | Must | P0→P1 | 本文なし観測 | 本文・ファイル名・認証Tokenが通常ログにない | T-LOG-01 | [06-security-privacy.md](06-security-privacy.md) |
| REQ-OPS-03 | Must | P1 | Export | ownerの出力に個人本文がなく退園・削除で失効 | T-EXPORT-01 | [06-security-privacy.md](06-security-privacy.md) |
| REQ-OPS-04 | Must | P1外部ベータ前 | 復旧・サポート | RPO24h／RTO48hの演習記録、連絡手順を用意 | T-RECOVERY-01 | [07-release-migration.md](07-release-migration.md) |
| REQ-NOTIFY-01 | Must | P1 | 画像完了Push | 拒否時もアプリ内取得、通知に本文なし、重複配信抑制 | T-PUSH-01 | [01-product-requirements.md](01-product-requirements.md) |
| REQ-LATER-01 | Must | P2／P3 | 後続6機能 | 初回スコープへ混入せず機能別に承認・評価。対象は01のREQ-LATER-01 | T-LATER-01 | [01-product-requirements.md](01-product-requirements.md) |
| REQ-RAG-01 | Must | P3 | 文書ACL | 無効版・他園・他Roleの文書が、答え・引用・Claudeへ送る本文に入らない。合格条件は08の「T-RAG-01の合格条件」 | T-RAG-01 | [01-product-requirements.md](01-product-requirements.md) |
| REQ-MEASURE-01 | Must | P1 | KPI | テストを除外し分母・重複・自己申告を区別 | T-KPI-01 | [01-product-requirements.md](01-product-requirements.md) |
| REQ-PERF-01 | Should | P1 | 性能目標 | 定義した端末・回線・データ量でp95を計測 | T-PERF-01 | [01-product-requirements.md](01-product-requirements.md) |
| REQ-RELEASE-01 | Must | P0→P1 | 仮URL・TestFlight | P0は固定仮URLとXcode実機。TestFlightはP1。本番審査未送信 | T-RELEASE-01 | [07-release-migration.md](07-release-migration.md) |
| REQ-QUALITY-01 | Must | P1 | 品質・単独評価 | 評価者とRubric承認・件数・コスト・限界を記録 | T-QUALITY-01 | [05-ai-feature-specs/evaluation-rubric.md](05-ai-feature-specs/evaluation-rubric.md) |
| REQ-GOV-01 | Must | 全Phase | 変更管理 | 要件・ADR・試験・理由を同時更新、結果を捏造しない | T-DOC-01 | [09-change-log.md](09-change-log.md) |
| REQ-UX-01 | Should | P1 | 履歴補助 | タイトル変更・ピン・アーカイブの権限を確認 | T-UX-01 | [01-product-requirements.md](01-product-requirements.md) |
| REQ-UX-02 | Could | P1以降 | ホーム補助 | お気に入り・並べ替えを利用者設定として分離 | T-UX-02 | [01-product-requirements.md](01-product-requirements.md) |

REQ-API-02の副Test IDはT-STREAM-02（P1、D-11-1）。上表のTest IDはPhase 0の照合に使うT-STREAM-01のままとする。

REQ-APP-02の以前の受入は「外部ベータは6機能、準備中Appは実行不可」。2026-10-16にその6機能から unlimited（chat）を外した5機能にした（HIRANO-477）。2026-12-07に geki（劇脚本メーカー）を加えて6機能にした（HIRANO-593）。2026-12-28に9つ（01のREQ-APP-02の「増やした9つ」）を加えて15機能にし、REQ-LATER-01の対象を15機能から6機能（mental、harassment、skillup、keihi、text、mendan）に減らした（HIRANO-835）。REQ-LATER-01のPhase列「P2／P3」は従来の表記のままで、「最初のリリースの後」を表す。着手順の正本は01。manualは最初のリリースに入ったので、T-RAG-01は最初のリリースの受入から外さない。REQ-RAG-01のPhase列は「P3」のまま残す。P1にすると、T-RAG-01を名前に持つ試験が無い間は `scripts/req-trace.mjs` が落ちるため。最初の試験を足すHIRANO-886で、この表と requirements-index.json を一緒にP1へ直す（HIRANO-884）。

REQ-AI-05（園ごとの API キー）は CR-027 で足した。T-KEY-01 のうち、保存・登録・削除・権限・露出は HIRANO-810 で試験した。実行が自分の園のキーだけで送られること、入力の誤りの 400 でキーの状態が変わらないこと、Gemini の保存しない指定は HIRANO-812 で試験した。入力したキーが画面・URL・端末の保存先に残らないことは HIRANO-811 で試験した。Claude の呼び出しと失敗の分類は HIRANO-813 で試験した（実 API は呼んでいない）。運営者の画面に事業者ごとの状態だけが出ることは HIRANO-825 で試験した。

## 個別AI App試験

| 機能 | テストID | 正本 |
|---|---|---|
| mail | T-FEAT-01 | [Core 6](05-ai-feature-specs/core6.md) |
| seisaku | T-FEAT-02 | [Core 6](05-ai-feature-specs/core6.md) |
| nurie | T-FEAT-03 | [Core 6](05-ai-feature-specs/core6.md) |
| illust | T-FEAT-04 | [Core 6](05-ai-feature-specs/core6.md) |
| unlimited | T-FEAT-05 | [minori AI](05-ai-feature-specs/unlimited.md) |
| youroku | T-FEAT-06 | [Core 6](05-ai-feature-specs/core6.md) |
| geki | T-FEAT-07 | [Core 6](05-ai-feature-specs/core6.md) |
| otayori | T-FEAT-08 | [増やした7つ](05-ai-feature-specs/core6.md) |
| denwa | T-FEAT-09 | [増やした7つ](05-ai-feature-specs/core6.md) |
| hiyari | T-FEAT-10 | [増やした7つ](05-ai-feature-specs/core6.md) |
| asobi | T-FEAT-11 | [増やした7つ](05-ai-feature-specs/core6.md) |
| hattatsu | T-FEAT-12 | [増やした7つ](05-ai-feature-specs/core6.md) |
| ehon | T-FEAT-13 | [増やした7つ](05-ai-feature-specs/core6.md) |
| kotoba | T-FEAT-14 | [増やした7つ](05-ai-feature-specs/core6.md) |
| manual | T-FEAT-15 | [園マニュアルAI](05-ai-feature-specs/manual.md) |

T-FEAT-01〜15は、すべて最初のリリースの対象（HIRANO-835、2026-12-28 本人決定）。以前は unlimited（T-FEAT-05）を次のリリースに回していた（HIRANO-593、2026-12-07）。T-FEAT-08〜14は HIRANO-850 で足した。合否は、core6の表の行と「増やした7つの決まり」で判定する。T-FEAT-05（unlimited）の合否は、core6の表の行と[unlimited](05-ai-feature-specs/unlimited.md)で判定する（HIRANO-871）。T-FEAT-15（manual）は HIRANO-884 で足した。合否は、本物の文書での30問と10問（manual.md の「園に開く条件」）で判定する。見せてはいけない文書が混ざらないことは T-RAG-01 で判定する。
