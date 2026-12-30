# 00 決定索引

状態：回答の記録。技術の動作保証・法務承認とは別。Q11〜Q34は直近の再整理質問への回答を採用し、それ以前の同番号を再利用しない。後の具体的回答は先の推奨を上書きする。

| 質問 | 回答 | 採用する内容 | 正本 |
|---|---|---|---|
| Q1 | B | Core 6から段階公開 | [01-product-requirements.md](01-product-requirements.md) |
| Q2 | 可能 | Dify資産はComputer Use等で取得可能。取得実行は未実施 | [05-ai-feature-specs/dify-inventory.md](05-ai-feature-specs/dify-inventory.md) |
| Q3 | 委任 | 取得可能なデータを選択的完全移行。後続回答で現行全件0 | [07-release-migration.md](07-release-migration.md) |
| Q4 | A | Capacitor継続 | [02-architecture-decisions/README.md](02-architecture-decisions/README.md) |
| Q5 | B | minori-2をデザイン基準 | [01-product-requirements.md](01-product-requirements.md) |
| Q6 | B | 職員間チャットは別Epic | [01-product-requirements.md](01-product-requirements.md) |
| Q7 | 指定 | メール＋パスワード＋メール確認 | [01-product-requirements.md](01-product-requirements.md)（REQ-AUTH-01） |
| Q8 | E→将来B | 当面無課金・上限あり、将来は園単位SaaS | [01-product-requirements.md](01-product-requirements.md) |
| Q9 | 指定 | 実名非推奨、園別保持、運営は原則本文不可 | [06-security-privacy.md](06-security-privacy.md) |
| Q10 | 指定 | Claude／Gemini中心、検索・OCR・音声を交換可能に | [05-ai-feature-specs/README.md](05-ai-feature-specs/README.md) |
| Q11 | 登録B／閲覧B | owner・admin管理、全員／管理者限定 | [01-product-requirements.md](01-product-requirements.md) |
| Q12 | C／追加A（CR-008で変更） | 成果物だけ明示共有。閲覧とコピー。ダウンロードは画像だけ。共同編集なし（D-8-3） | [01-product-requirements.md](01-product-requirements.md) |
| Q13 | C／再入園A | 退園で個人データへのアクセスを停止し、共有物は残す。再入園で保持中の本人履歴は復元し、旧共有物の管理権は戻さない（D-8-1） | [03-data-architecture.md](03-data-architecture.md) |
| Q14 | A | 推奨保持期間を採用。詳細はセキュリティ文書 | [06-security-privacy.md](06-security-privacy.md) |
| Q15 | C→公開後B | ベータ完全招待制、公開後の園作成は承認制 | [01-product-requirements.md](01-product-requirements.md) |
| Q16 | A | owner／admin／member。最後のownerの退園・降格・アカウント削除を拒否（D-8-2） | [01-product-requirements.md](01-product-requirements.md) |
| Q17 | B | 国内向け日本語UI、一部生成物の多言語出力 | [01-product-requirements.md](01-product-requirements.md) |
| Q18 | iOS B／Web B／Offline B | iPhone・iPad、Safari・Chrome・Edge、下書きと再送 | [01-product-requirements.md](01-product-requirements.md)。オフラインは[06](06-security-privacy.md) |
| Q19 | ドメインなし・正式登録なし | 具体URL／Bundle IDは未入力。Q63で仮ドメイン採用 | [07-release-migration.md](07-release-migration.md) |
| Q20 | B | メール送信基盤の選定を委任 | [07-release-migration.md](07-release-migration.md) |
| Q21 | B／上限A | 機能別クレジット。1,000円警告と3,000円の高原価処理停止は園ごと。サービス全体の緊急上限は別（D-7-2、月15,000円は※提案値） | [03-data-architecture.md](03-data-architecture.md) |
| Q22 | 写真B／実名B／安全A | 写真分析可・本人再現不可、実名検知警告、安全導線 | [06-security-privacy.md](06-security-privacy.md) |
| Q23 | B／基準承認 | 用途・形式・品質同等以上。文章の完全一致は不要 | [05-ai-feature-specs/evaluation-rubric.md](05-ai-feature-specs/evaluation-rubric.md) |
| Q24 | B | 残り機能は準備中、Core 6を主表示 | [01-product-requirements.md](01-product-requirements.md) |
| Q25 | A | React Router＋Hono案はPoC合格を条件に採用 | [02-architecture-decisions/README.md](02-architecture-decisions/README.md) |
| Q26 | B | minori-v2別リポジトリ | [02-architecture-decisions/README.md](02-architecture-decisions/README.md) |
| Q27 | B／現行全件0 | 段階切替。ゼロ件の移行基盤を先行実装しない | [07-release-migration.md](07-release-migration.md) |
| Q28 | B | 本文なしイベント・クラッシュ情報 | [06-security-privacy.md](06-security-privacy.md) |
| Q29 | B | 期限付き・同意付きサポート。Q68の本人承認を優先 | [06-security-privacy.md](06-security-privacy.md) |
| Q30 | B | 画像・長時間処理完了Push。Phase 0では実装しない | [07-release-migration.md](07-release-migration.md) |
| Q31 | D | 将来の園プラン＋人数＋AIクレジット | [01-product-requirements.md](01-product-requirements.md) |
| Q32 | 3指標指定 | 週次利用園数、成果物再利用率、作業時間削減 | [01-product-requirements.md](01-product-requirements.md) |
| Q33 | A | 本人履歴と園管理データの権限別エクスポート | [06-security-privacy.md](06-security-privacy.md) |
| Q34 | B | 運営主体決定済み、規約等は未作成 | [07-release-migration.md](07-release-migration.md) |
| Q35 | A／氏名指定 | 個人・平野紀仁。Apple登録情報は後で入力 | [07-release-migration.md](07-release-migration.md) |
| Q36 | A | モデル選択UIなし、サーバー側自動選定 | [05-ai-feature-specs/README.md](05-ai-feature-specs/README.md) |
| Q37 | B | 検索必要性の自動判定＋ユーザー指定 | [05-ai-feature-specs/README.md](05-ai-feature-specs/README.md) |
| Q38 | 指定 | 1枚、1024px相当、再生成も1画像クレジット | [05-ai-feature-specs/core6.md](05-ai-feature-specs/core6.md) |
| Q39 | B | キャラクター・作家風は一般化した独自表現 | [05-ai-feature-specs/core6.md](05-ai-feature-specs/core6.md) |
| Q40 | B | 生成文章のアプリ内編集・保存 | [03-data-architecture.md](03-data-architecture.md) |
| Q41 | B | 回答単位で明示提供した本文のみ品質改善に使用 | [06-security-privacy.md](06-security-privacy.md) |
| Q42 | B | 共有範囲は全員／owner・admin限定、管理削除に理由・監査 | [01-product-requirements.md](01-product-requirements.md)（REQ-CONTENT-04） |
| Q43 | A | 園申請は園名・都道府県・役職・連絡先メール | [01-product-requirements.md](01-product-requirements.md) |
| Q44 | A | ベータRPO24h／RTO48h | [07-release-migration.md](07-release-migration.md) |
| Q45 | A | 通常2営業日、重大障害24h以内の初動目標 | [07-release-migration.md](07-release-migration.md) |
| Q46 | B | ベータ2FA任意、有料公開前owner・admin必須 | [06-security-privacy.md](06-security-privacy.md) |
| Q47 | A | Core 6の具体的入出力仕様承認 | [05-ai-feature-specs/core6.md](05-ai-feature-specs/core6.md) |
| Q48 | A | AI出力は下書き、外部自動送信・提出なし | [01-product-requirements.md](01-product-requirements.md) |
| Q49 | A | 個人ワークスペースなし | [01-product-requirements.md](01-product-requirements.md) |
| Q50 | A | 複数園可、実行時の園へデータ固定、園間コピーなし | [03-data-architecture.md](03-data-architecture.md) |
| Q51 | B | 内部順次実装、外部ベータCore 6一斉提供 | [07-release-migration.md](07-release-migration.md) |
| Q52 | A | 低原価優先、昇格最大1回。Q76で発動条件を限定 | [05-ai-feature-specs/README.md](05-ai-feature-specs/README.md) |
| Q53 | B | 検索 自動／ON／OFF、初期値自動 | [05-ai-feature-specs/README.md](05-ai-feature-specs/README.md) |
| Q54 | A | 運営画面を園承認・Usage・監査等に限定 | [01-product-requirements.md](01-product-requirements.md) |
| Q55 | A | 成人の園職員のみ、子ども・保護者アカウントなし | [01-product-requirements.md](01-product-requirements.md) |
| Q56 | A | 児童写真初回確認、録音開始ごと確認 | [06-security-privacy.md](06-security-privacy.md) |
| Q57 | A | 絶対30日、14日未使用で失効、重要操作再認証 | [06-security-privacy.md](06-security-privacy.md) |
| Q58 | A | 3〜5園・20〜50人・4週間のベータ計画 | [07-release-migration.md](07-release-migration.md) |
| Q59 | A | 表示名minori | [01-product-requirements.md](01-product-requirements.md) |
| Q60 | A | メール確認前の通常ログイン・AI・園参加なし | [06-security-privacy.md](06-security-privacy.md) |
| Q61 | A | Product Decision Baseline／Phase 0 Candidateに変更 | [README.md](README.md) |
| Q62 | A | iOS認証を3方式で比較し安全性・安定性で選定 | [02-architecture-decisions/ADR-050-ios-auth.md](02-architecture-decisions/ADR-050-ios-auth.md) |
| Q63 | 独自指定 | WebはCloudflare仮ドメイン、iOSはXcode実機・TestFlight、本番申請前まで | [07-release-migration.md](07-release-migration.md) |
| Q64 | A | 認証を含むSchema・Migrationの正本はDrizzle | [02-architecture-decisions/ADR-051-migrations.md](02-architecture-decisions/ADR-051-migrations.md) |
| Q65 | A | 現在の所属と参加・退園・再入園イベントを分離 | [03-data-architecture.md](03-data-architecture.md) |
| Q66 | A／履歴A・20版 | AI原文・下書き・版・共有を分離、保存版は直近20版 | [03-data-architecture.md](03-data-architecture.md) |
| Q67 | 確定 | 退会者が園へ共有した成果物も取消期限（30日）の後に消す（2026-12-16 本人決定、CR-022） | [06-security-privacy.md](06-security-privacy.md) |
| Q68 | A／分離承認 | 同意履歴を保存。非共有会話は本人だけがサポート許可 | [06-security-privacy.md](06-security-privacy.md) |
| Q69 | A | 保持短縮は既存にも適用、7日警告。削除済みを復活させない | [06-security-privacy.md](06-security-privacy.md) |
| Q70 | A／7日／再送 | メール指定・1回限り招待。標準7日、再送可能 | [03-data-architecture.md](03-data-architecture.md) |
| Q71 | A | チャットturns／フォームai-runs、Runは共通状態管理 | [04-api-contract.yaml](04-api-contract.yaml) |
| Q72 | A | 障害等で利用者枠返却、再生成は新Run、実原価は別計上 | [03-data-architecture.md](03-data-architecture.md) |
| Q73 | A | 不変Usage台帳＋推定枠予約・精算・解放 | [03-data-architecture.md](03-data-architecture.md) |
| Q74 | A | 即時アクセス停止→30日取消→本体削除→Backup自然失効 | [06-security-privacy.md](06-security-privacy.md) |
| Q75 | A | 端末永続保存はテキスト・選択値・送信メタデータ、ファイルは再選択 | [06-security-privacy.md](06-security-privacy.md) |
| Q76 | A | 機械判定可能な失敗のみ昇格、安全上の拒否で再実行しない | [05-ai-feature-specs/README.md](05-ai-feature-specs/README.md) |
| Q77 | 評価者A／Rubric A | 平野氏のみ評価、Rubric原案は実装側が作り本人が承認 | [05-ai-feature-specs/evaluation-rubric.md](05-ai-feature-specs/evaluation-rubric.md) |
| Q78 | A | Phase 0は最小基盤・テキストAI1機能、RAG・Push等は除外 | [08-phase0-test-plan.md](08-phase0-test-plan.md) |
| Q79 | A | 提示済みPoC合格基準を採用、試験は未実施 | [08-phase0-test-plan.md](08-phase0-test-plan.md) |
| Q80 | A／A | UI基盤不適合時Next.js再評価、認証不適合時iOSを止めBridge／Expo再検討 | [02-architecture-decisions/README.md](02-architecture-decisions/README.md) |
| Q81 | A | 文書分割、要件ID・優先度・Phase・受入条件・試験を紐付け | [11-requirements-traceability.md](11-requirements-traceability.md) |

## v0.7 仮決定（2026-10-09）

レビューH-1〜H-4への判断。すべて仮決定であり、再検討できる。※提案値は仮の数値のまま残す。正本は各CRの所管ファイルと[09](09-change-log.md)。

| ID | 仮決定 | 採用する内容 | 正本 |
|---|---|---|---|
| D-1-1 | B | local証跡を合格根拠にできる範囲は08「判定環境」列に従う | [08-phase0-test-plan.md](08-phase0-test-plan.md) |
| D-1-2 | A | Phase 0（G1）はXcode署名の実機まで。TestFlightはP1 | [07-release-migration.md](07-release-migration.md) |
| D-1-3 | A | T-CONSENT-01のP0は規約・プライバシー同意の記録と撤回。サポート閲覧許可はP1 | [08-phase0-test-plan.md](08-phase0-test-plan.md) |
| D-1-4 | 承認（仮） | CR-001の追加判定条件を採用。※提案値（各1回以上、各1台、remote 1系列）は仮の数値 | [08-phase0-test-plan.md](08-phase0-test-plan.md) |
| D-2-1 | A | ai_run_resultsをテキストAI原文の正本とし、P1のartifactsは参照だけ持つ | [03-data-architecture.md](03-data-architecture.md) |
| D-2-2 | A | AI入力・結果本文の保持は会話と同じ。既定365日、園は30／90／180／365／730日から選択 | [06-security-privacy.md](06-security-privacy.md) |
| D-2-3 | B | 端末下書きのTTLは7日。編集で延長しない | [06-security-privacy.md](06-security-privacy.md) |
| D-3-1 | A | 所属操作の冪等キーはbodyのoperationId。招待とAIのIdempotency-Keyヘッダーとは別 | [04-api-contract.yaml](04-api-contract.yaml) |
| D-3-2 | A | owner移譲は昇格してから自分を降格する2操作。ownerは複数でもよい | [01-product-requirements.md](01-product-requirements.md) |
| D-3-3 | A | 最後のowner保護は403 MEMBERSHIP_FORBIDDEN。理由の内訳は返さない | [04-api-contract.yaml](04-api-contract.yaml) |
| D-3-4 | A | メンバー一覧はowner／adminが全員、memberは自分だけ。メールアドレスは返さない | [04-api-contract.yaml](04-api-contract.yaml) |
| D-3-5 | A | 退園時の現在所属行は物理削除し、membership_eventsと監査で履歴を残す | [03-data-architecture.md](03-data-architecture.md) |
| D-4-1 | A | refused／emptyはRun.outcome（kindとcode）。SSEの種別は7種のまま | [04-api-contract.yaml](04-api-contract.yaml) |
| D-4-2 | A | partialはPhase 0とCore 6ベータでは保存・表示しない | [05-ai-feature-specs/core6.md](05-ai-feature-specs/core6.md) |
| D-4-3 | B | status=succeededかつsettlement_status=reconciliation_pendingでも結果を返す | [02-architecture-decisions/ADR-052-ai-execution-cost.md](02-architecture-decisions/ADR-052-ai-execution-cost.md) |
| D-4-4 | A | GET Runのプロパティ名はsnake_case。camelCaseは契約に合わない | [04-api-contract.yaml](04-api-contract.yaml) |
| D-4-5 | A | Error.request_idは任意。codeはUPPER_SNAKE | [04-api-contract.yaml](04-api-contract.yaml) |

## v0.7 仮決定（2026-10-10）

未決3件への判断。仮決定であり、再検討できる。※提案値は仮の数値のまま残す。

| ID | 仮決定 | 採用する内容 | 正本 |
|---|---|---|---|
| D-1-5 | A | 証跡検査はv0.7の08と11を読み、Phase 0のTest ID 26件を照合する | [08-phase0-test-plan.md](08-phase0-test-plan.md) |
| D-3-6 | A | listMembersは非所属または不明な園を404にする。他の園スコープAPIと同じく存在を秘匿する | [04-api-contract.yaml](04-api-contract.yaml) |
| D-3-7 | A | メンバー一覧の上限は128件のまま。※提案値は維持する | [04-api-contract.yaml](04-api-contract.yaml) |

## CR-007 仮決定（2026-10-10）

完了範囲、園ごとの予算、ベータのAI成功率。仮決定であり、再検討できる。緊急上限の月15,000円は※提案値であり、最終額ではない。

| ID | 仮決定 | 採用する内容 | 正本 |
|---|---|---|---|
| D-7-1 | A | 今回の完了からベータ判定を外す。REL-BLOCK-01とQ67は、実データの外部ベータ開始前と申請準備完了前の関門だった（2026-12-16 に解決、CR-022） | [07-release-migration.md](07-release-migration.md) |
| D-7-2 | C | 月1,000円の警告と月3,000円の高原価処理停止は園ごと。サービス全体の緊急上限は別。金額は月15,000円（※提案値、最終額ではない） | [03-data-architecture.md](03-data-architecture.md) |
| D-7-3 | A | ベータのAI成功率95%はRun単位。分母から利用者の取消（cancelled）、refused、emptyを除く。アプリ起因のエラー率1%未満は別指標 | [08-phase0-test-plan.md](08-phase0-test-plan.md) |

## CR-010 仮決定（2026-10-10）

招待の再発行、保持期間の変更者、Phase 0の最初のowner。仮決定であり、再検討できる。

| ID | 仮決定 | 採用する内容 | 正本 |
|---|---|---|---|
| D-3-8 | A | 期限切れ招待の再発行は同じレコードをexpiredからpendingへ戻し、Token版と7日期限を更新する。revokedとacceptedは再発行しない | [03-data-architecture.md](03-data-architecture.md) |
| D-3-9 | A | 保持期間を変えられるのはownerのみ | [06-security-privacy.md](06-security-privacy.md) |
| D-3-10 | A | Phase 0の最初のownerは監査行つきの運営CLIで作る。スクリプトは `scripts/bootstrap-owner.mjs`（HIRANO-562） | [03-data-architecture.md](03-data-architecture.md) |

## CR-008 仮決定（2026-10-10）

共有物の退園、最後のownerのアカウント削除、ダウンロード、保持期間。仮決定であり、再検討できる。Q67 は 2026-12-16 に「退会者の共有物も30日後に消す」で決まった（CR-022）。

| ID | 仮決定 | 採用する内容 | 正本 |
|---|---|---|---|
| D-8-1 | A | 作成者が退園しても共有物は残す。表示は「退園済み」。管理はownerとadmin。再入園しても、退園前に作った共有物の管理権は戻さない | [03-data-architecture.md](03-data-architecture.md) |
| D-8-2 | A | 最後のownerのアカウント削除は受け付けない。先にownerを移すか、園を削除する。園の削除へは連鎖させない | [01-product-requirements.md](01-product-requirements.md) |
| D-8-3 | C | 共有物のダウンロードは画像だけ。テキストは閲覧とコピー。Q12をこの決定で変える。共有画面は、端末へ保存した分を回収できないと示す | [01-product-requirements.md](01-product-requirements.md) |
| D-8-4 | A | 共有物は共有した日から園の会話保持期間（既定365日）まで残す。解除したら閲覧を止め、30日の取消期間のあと削除する | [06-security-privacy.md](06-security-privacy.md) |

## CR-009 仮決定（2026-10-10）

共有の元になる下書きと、チャット回答をArtifactにしないこと。仮決定であり、再検討できる。

| ID | 仮決定 | 採用する内容 | 正本 |
|---|---|---|---|
| D-9-1 | A | 共有するのは今の下書き。未保存の内容も対象で、保存済みの版だけには限らない。draft_revisionが食い違えば409。共有はsnapshotのコピーで、20版を消費しない | [03-data-architecture.md](03-data-architecture.md) |
| D-9-2 | A | チャット（unlimited）の回答はArtifactにしない。共有と編集の対象はフォーム型の機能だけ。フォーム型は、[core6](05-ai-feature-specs/core6.md)の表でUIがformの機能 | [01-product-requirements.md](01-product-requirements.md) |

## CR-011 仮決定（2026-10-10）

ストリーミング切断試験の回数と、断片再現の分離。仮決定であり、再検討できる。各10回は※提案値。

| ID | 仮決定 | 採用する内容 | 正本 |
|---|---|---|---|
| D-11-1 | A | T-STREAM-01は08のSSE切断9パターンを各10回行う。回数は※提案値。合格は全体で最終結果を95%以上復元すること。断片の完全再現はT-STREAM-02（P1）に分け、Phase 0の26件には入れない | [08-phase0-test-plan.md](08-phase0-test-plan.md) |

## HIRANO-477（2026-10-16）

unlimited（chat、minori AI）は将来の候補。直近はやらない。Issueは Canceled のまま。表の行は残す。Q51の「外部ベータCore 6一斉提供」のうち、このチャットは直近の一斉提供に入れない。Q51の行は残す。直近かどうかの正本は [core6](05-ai-feature-specs/core6.md)、[01](01-product-requirements.md) の REQ-APP-02、[07](07-release-migration.md)、[11](11-requirements-traceability.md)。

## HIRANO-593（2026-12-07）

2026-12-04の打ち合わせで話した旧minori（v1）の21アプリの採否をもとに、本人が3点を決めた。HIRANO-477の決定は「直近はやらない」から「次のリリースに回す」へ言い換えたが、最初のリリースに入れない点は変わらない。HIRANO-477のIssueの状態（Canceled）は変えない。Q51とHIRANO-477の行は残す。下の表の「最初のリリースのアプリ」と「後続8つの着手順」は、HIRANO-835（2026-12-28）で置き換えた。

| 論点 | 決定 | 正本 |
|---|---|---|
| 最初のリリースのアプリ | mail、seisaku、nurie、illust、youroku、geki（劇脚本メーカー）の6つ。minori AI（unlimited）は次のリリース。illustは含めるが出し方は要検討 | [01](01-product-requirements.md) の REQ-APP-02 |
| 後続8つの着手順 | お便り→保護者電話対応→ヒヤリハット報告→保育あそび提案→発達特性サポート→絵本ソムリエ→モンテ流言葉変換→園マニュアルAI | [01](01-product-requirements.md) の REQ-LATER-01 |
| 対応端末 | 最初はWeb（スマホのブラウザを含む）とiOS。Androidアプリは後回し | [01](01-product-requirements.md) の REQ-PLAT-01 |

## CR-027（2026-12-27）園ごとの API キー

すべて本人決定。D-27-1・D-27-2・D-27-9 は 2026-12-27、ほかは 2026-12-28 に、おすすめの案を本人が承認した。

| ID | 状態 | 採用する内容 | 正本 |
|---|---|---|---|
| D-27-1 | 本人決定 | 園が自分で Claude と Gemini を契約し、そのキーを登録する。請求は各園 | [01](01-product-requirements.md) の REQ-AI-05 |
| D-27-2 | 本人決定 | 設定画面に登録欄を置く（iPhone・iPad のアプリには出さない。D-27-15）。キーは暗号化して DB に置き、暗号化の鍵は DB とは別の Worker の Secret にする | [ADR-054](02-architecture-decisions/ADR-054-organization-ai-keys.md) |
| D-27-3 | 本人決定 | 登録・差し替え・削除は owner だけ。パスワードを入れ直す。admin は状態だけ、member は使えるかどうかだけを見る | [01](01-product-requirements.md) の REQ-AI-05 |
| D-27-4 | 本人決定 | 片方だけの登録でもよい。Claude で文章の4機能、Gemini で画像の2機能が使える | [01](01-product-requirements.md) の REQ-AI-05 |
| D-27-5 | 本人決定 | 未登録なら、入力の前に知らせて受付を断る。実行は始まらず、利用回数も減らない | [ADR-054](02-architecture-decisions/ADR-054-organization-ai-keys.md) |
| D-27-6 | 本人決定 | 事業者がキーを無効と答えたら、新しい受付を止め、owner の画面に出す（メールは送らない）。支払い・上限・混雑では止めない | [ADR-054](02-architecture-decisions/ADR-054-organization-ai-keys.md) |
| D-27-7 | 本人決定 | 全園共通のキーは残さない。別の園や運営者のキーへ切り替えない。そのため、登録していない園は AI を使えず、運営が肩代わりする手段もない | [01](01-product-requirements.md) の REQ-AI-05 |
| D-27-8 | 本人決定 | 差し替えは新しいキーを確認できてから切り替える。削除は即時で、取消の期間を置かない。園の削除を依頼したときもその時点で消し、依頼を取り消したら登録し直す | [06](06-security-privacy.md) |
| D-27-9 | 本人決定 | 園ごとの月の線（D-7-2）は、既定を1,000円で警告・3,000円で画像などの停止のままにし、owner が自分の園の額を変えられる | [03](03-data-architecture.md) |
| D-27-10 | 本人決定 | 台帳の金額は見積もりとして見せ、請求額とは書かない。サービス全体の緊急上限（月15,000円、※提案値）は、園の契約での利用には当てない | [03](03-data-architecture.md) |
| D-27-11 | 本人決定 | 送り先の事業者は変わらず、職員の入力が園の契約者に見えないようにするので、外部AI送信の許可は取り直さない。見えないようにできなければ、本人に戻して決め直す。規約・ポリシーは契約者が園に変わる点を直し、その版が上がるときは今の決まりどおり全員に再同意を求める | [06](06-security-privacy.md) |
| D-27-12 | 本人決定 | App Store の審査や運営の確認に使う園だけ、運営者が自分で契約したキーを同じ画面から登録する | [07](07-release-migration.md) |
| D-27-13 | 本人決定 | 月の線の額は変えられるが、停止の線をなくすことはできない。停止の線が動くまで、園のキーでの受付を本番で開けない | [03](03-data-architecture.md) |
| D-27-14 | 本人決定 | owner が入れられる停止の額の上限は10,000円（2026-12-28、100,000円の案を見て本人が下げた） | [03](03-data-architecture.md) |
| D-27-15 | 本人決定 | iPhone・iPad のアプリでは、キーの登録と差し替えの操作、事業者へのリンクを出さない。登録は Web だけで行う（2026-12-28。App Review で断られるおそれを減らすため） | [01](01-product-requirements.md) の REQ-AI-05 |

## HIRANO-835（2026-12-28）最初のリリースのアプリ

2026-12-28 22:59 JST に、本人が9つのAppを必須にすると決めた。「必須」は「最初のリリースに含める」と読んで本人に伝え、23:02 JST に「OK」の返事をもらった。HIRANO-593の表のうち「最初のリリースのアプリ」と「後続8つの着手順」を、次の表で置き換える。「対応端末」は変えない。HIRANO-477とHIRANO-593の行は残す。Q1・Q24・Q47・Q51とD-4-2のCore 6は、回答した時点の最初のリリースの呼び名で、行は残す。D-27-4の「文章の4機能」「画像の2機能」も、回答した時点の6つを指す。

本人が決めたのは最初のリリースの範囲。着手順と評価の件数の行は、HIRANO-835に書いた進め方を写したもの。

| 論点 | 決定 | 正本 |
|---|---|---|
| 最初のリリースのアプリ | mail、seisaku、nurie、illust、youroku、geki の6つに、denwa、otayori、hiyari、kotoba、hattatsu、asobi、ehon、manual、unlimited の9つを足した15（本人決定）。illustの出し方は要検討のまま | [01](01-product-requirements.md) の REQ-APP-02 |
| 増やした9つの着手順 | HIRANO-835の子イシューの依存に従う。園マニュアルAIは最後 | [01](01-product-requirements.md) の REQ-LATER-01 |
| 後続の候補 | mental、harassment、skillup、keihi、text、mendan の6つ。着手順は未定 | [01](01-product-requirements.md) の REQ-LATER-01 |
| minori AI（unlimited） | 次のリリースから、最初のリリースに移す | [01](01-product-requirements.md) の REQ-APP-02、[core6](05-ai-feature-specs/core6.md) |
| 増やした9つの評価の件数 | 未定。費用の見積もりと本人の OK のあとに決める | [evaluation-rubric](05-ai-feature-specs/evaluation-rubric.md) |

## HIRANO-850（2026-12-28）増やした7つの入力と出力

2026-12-28 23:55 JST に、本人がカードで3つを決めた。

| 論点 | 決定 | 選ばなかった案 | 正本 |
|---|---|---|---|
| otayori、denwa、hiyari、asobi、hattatsu、ehon、kotoba の作り方 | 案の入力と出力のフォーム型で作る。旧minoriの使い方（denwaはフォームとチャット、ほかの6つはチャット）から変える。04のfeatureの一覧に7つのidを足す | 旧minoriと同じチャットで作る | [01](01-product-requirements.md) の REQ-APP-01、[core6](05-ai-feature-specs/core6.md) |
| hattatsu での子どもの情報 | 名前と診断名を入れないよう案内し、送る前に確認を出す。共有は園長（owner）と管理者（admin）だけ | 専門家に見てもらってから出す | [core6](05-ai-feature-specs/core6.md)、[01](01-product-requirements.md) の REQ-CONTENT-03 |
| ehon の本が実在するかの確かめ方 | Claudeのウェブ検索で確かめる。料金は園のClaudeの契約に請求される | 検索しない | [core6](05-ai-feature-specs/core6.md)、[01](01-product-requirements.md) の REQ-AI-03 |

ehon でいつも検索し、「自動／ON／OFF」の欄を出さないことは、3つ目の決定から導いた。本人の回答そのものではなく、Q53（検索は自動／ON／OFF、初期値自動）の例外にあたる。

## HIRANO-884（2026-12-29）園マニュアルAI

2026-12-29 14:18 JST に、本人がカードで「おすすめの5つで始める」を選んだ。要件と04の契約をこれに合わせて直すことも、この選択に含む。上の HIRANO-835 の表の「園マニュアルAIは最後」は、下の「着手と公開の時期」で置き換えた。実際の API の費用、deploy、園への公開は含まない。

| 論点 | 決定 | 選ばなかった案 | 正本 |
|---|---|---|---|
| 文書を AI に渡す方法 | 質問を言い換えて、合いそうな10ページを探して渡す。15ページ（45,000バイト）くらいまでの園では全部渡す | 意味の近さで探す仕組みを足す、いつも全部渡す、Cloudflare AI Search に任せる | [manual](05-ai-feature-specs/manual.md) |
| スキャンした PDF の読み取り | Claude の Haiku で読み、管理者が確かめてから公開する | Sonnet で読む、最初は受け付けない | [manual](05-ai-feature-specs/manual.md) |
| 答え方 | 質問1つに答え1つ。文書に無ければ「園のマニュアルには見つかりませんでした」とだけ出す | 一般的な答えも出す、会話を続けるチャット | [manual](05-ai-feature-specs/manual.md) |
| Cloudflare のプラン | 無料のまま作り、1日の枠の5割を使ったら相談する | 作り始めるときに有料にする | [設計書](../../implementation/manual-rag.md) |
| 着手と公開の時期 | 作るのは先に始める。園に開くのは、Phase 0 の合格（G1）と T-RAG-01 の合格のあと | Phase 0 の合格まで作り始めない、できしだい園に開く | [01](01-product-requirements.md) の REQ-LATER-01 |

上限の値、残す日数、見せる範囲の初めの値などの細部は、設計書の「こちらで決めたこと」にある。本人の回答そのものではなく、実装側が決めて設計書に書いたもの。

設計書に無かった次の6つは、2026-12-29 19:19 JST に、本人がカードで「この案で決める」を選んだ。正本は[manual](05-ai-feature-specs/manual.md)。

- 1園1GB の上限には、前の版と、消して30日以内の文書も数える。
- 公開していない版は文書1つに1つまで。owner と admin がいつでも捨てられる。
- スキャンの1日の上限は、日本時間の朝9時に区切る。
- 職員には文書の一覧を見せない。送られた質問の一覧に、送った人の名前と日時を出さない。
- 質問の画面にも「AIの結果は下書きです…」の文を出す。
- 見せられない前の答えには「この答えは、いまは表示できません」と出す。

## HIRANO-642（2026-12-30）検索と月の停止額

2026-12-30 08:49 JST に、本人が「全部おすすめで！」と答えて決めた。

| 論点 | 決定 | 選ばなかった案 | 正本 |
|---|---|---|---|
| 園の今月の額が停止の線に達したときの ehon | いつも検索するので、画像と同じように新しい受付を止める | 文章の機能なので止めない | [03](03-data-architecture.md)、[core6](05-ai-feature-specs/core6.md) |

## HIRANO-871（2026-12-29）minori AI

2026-12-29 14:18 JST に、本人がカードで「おすすめの5つで始める」を選んだ。要件と04の契約をこれに合わせて直すことも、この選択に含む。実際の API の費用、deploy、園への公開は含まない。

| 論点 | 決定 | 選ばなかった案 | 正本 |
|---|---|---|---|
| 返事を少しずつ見せる方法 | Cloudflare の Durable Objects で実行し、画面が約1秒ごとに続きを取る。動かなければ Queues に替える | 途中の文章を DB へ書く、書き終わってから全部出す | [ADR-052](02-architecture-decisions/ADR-052-ai-execution-cost.md) |
| 使うモデル | Haiku 5.5 で始める。相談30問で Sonnet 5.6 と比べ、足りなければ替える | はじめから Sonnet 5.6、Opus 5.6 | [05](05-ai-feature-specs/README.md) の「Provider選定」 |
| 前の話を覚える範囲 | 直近の約16やりとりまで。要約は作らない | 直近の約8やりとりと要約、全部 | [unlimited](05-ai-feature-specs/unlimited.md) |
| 検索と画像の添付 | 検索は最初のリリースに入れる。画像の添付は次のリリース | 両方入れる、両方とも次のリリース | [unlimited](05-ai-feature-specs/unlimited.md)、[04](04-api-contract.yaml) |
| 1人が月に使える回数 | 返事300回。そのうち検索を使う返事は30回まで | 検索の上限を付けない、上限なし | [03](03-data-architecture.md) |

D-4-2 の「partial は保存・表示しない」は、minori AI では「書いている途中の文章は見せるが、失敗したら消し、保存しない」に置き換える。ほかの機能では変えない。D-4-1（SSE に本文を載せない）と D-9-2（返事を Artifact にしない）は変えない。

4,000文字の上限、止めたときの数え方、パスワードを聞かずに会話を消せることなどの細部は、[設計書](../../implementation/unlimited-chat.md)の「こちらで決めたこと」にある。本人の回答そのものではなく、実装側が決めて設計書に書いたもの。

設計書に無かった次の6つは、2026-12-30 19:39 JST に、本人がカードで「この案で決める」を選んだ。正本は[unlimited](05-ai-feature-specs/unlimited.md)と[03](03-data-architecture.md)。

- 会話の画面にも「AIの結果は下書きです…」の文を出す（文は[06](06-security-privacy.md)）。
- 検索の回数か、園の月の停止の線に届いたら、「ON」は断り、「自動」は検索せずに答える。
- 検索したあとで返事が失敗した・止めた・受け取れなかったときも、検索の1回と数える。
- 消した会話を戻すための一覧には、本人にだけ題名を出す。
- 会話の題名の変更、ピン留め、アーカイブは、最初は作らない。
- 返事への評価と、品質改善のための本文の提供は、最初は受け付けない。

## 優先順位

ユーザーの最新明示回答 ＞ 以前の回答 ＞ 旧文書の推奨。外部サービス規約・技術制約と衝突する場合は、黙ってどちらかへ変更せずリスク台帳へ記載する。

今回の要注意差分はQ63（仮URL／TestFlight）、Q70（常にメール指定招待で開始）、Q77（単独評価）。Q67 は 2026-12-16 に共有物も消す方針で決まった（CR-022）。
