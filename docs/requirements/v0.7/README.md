# minori v2 要件定義書 v0.7 — 総覧

更新日：2026-10-09  
文書状態：**Product Decision Baseline / Phase 0 Candidate**  
運営主体：個人名義・平野紀仁  
対象：日本国内の成人の園職員／Web・Capacitor iOS（iPhone・iPad）

## この版の意味

Q1〜Q81の回答、v0.5本文、v0.5レビューを統合したv0.6を複製し、レビューH-1〜H-4（CR-001〜CR-004）を反映した版。Q63は選択肢Aではなく、ユーザーが記した独自の完了条件を採用する。Q70はメール指定・1回限り・7日・再送可能、Q77は平野氏のみが評価する。CRに伴う判断D-1-1〜D-4-5は仮決定（2026-10-09）であり、決定索引と09に記録する。

**設計書を更新した段階であり、実装、デプロイ、Dify資産取得、PoC合格、TestFlight配布は未実施。** 文書の構文検査とアプリの動作確認を混同しない。

## 今回の開発完了地点

Webは管理する固定のCloudflare仮ドメインで操作可能。iOSはXcodeからビルド・署名・実機検証を行い、App Store ConnectへアップロードしたビルドをTestFlightでインストール・更新・操作できる。最初のリリースの15機能（[01](01-product-requirements.md) の REQ-APP-02）と必須受入試験が完了し、本番App Store審査へ提出する前で止める。

独自ドメイン購入を今回の必須条件にしない。App Store Connectへのアプリ登録やTestFlight配布は、本番審査への提出とは区別する。外部テスターへ配布する場合のTestFlight App Reviewは別途必要な工程として扱う。[S01–S05]

Phase 0の完了は、この全体完了ではない。まず認証・園分離・AI実行・原価記録を検証し、その後Core 6実装、内部TestFlight、園でのベータ検証へ進む。最初のリリースに増やした9つの着手の順番は01のREQ-LATER-01に従う。正式な定義は[配布・移行計画](07-release-migration.md)に置く。

## 読む順序と正本

| 文書 | 何を決めるか |
|---|---|
| [00 決定索引](00-decision-index.md) | Q1〜Q81の回答と優先順位 |
| [01 プロダクト要件](01-product-requirements.md) | 画面、利用者、園、共有、運用の要件 |
| [02 アーキテクチャ判断](02-architecture-decisions/README.md) | 技術候補、認証Spike、DB管理、実行設計 |
| [03 データ設計](03-data-architecture.md) | データの正本、関係、制約、状態遷移 |
| [04 API Contract](04-api-contract.yaml) | アプリ独自APIの設計ドラフト |
| [05 AI機能仕様](05-ai-feature-specs/README.md) | Core 6・minori AI・増やした7つ・園マニュアルAIの機能仕様、Dify棚卸し、評価Rubric |
| [06 セキュリティ・プライバシー](06-security-privacy.md) | 認可、同意、削除、保持、端末保存 |
| [07 配布・移行](07-release-migration.md) | Cloudflare仮URL、Xcode、TestFlight、非公開状態での完了 |
| [08 PoC・受入試験](08-phase0-test-plan.md) | 試験手順、合格数、未実施の記録 |
| [09 変更・レビュー対応](09-change-log.md) | v0.5との差分、未解決リスク |
| [10 一次資料](10-source-register.md) | 技術・配布条件の外部根拠 |
| [11 要件追跡表](11-requirements-traceability.md) | 要件ID、優先度、Phase、受入条件、テストID |

本書は索引であり、数値や個別ルールの複製を正本としない。ファイルごとの所管に従う。要件を変えるときは Linear イシュー、ADR、受入試験、変更理由を同時に更新する。開発管理の正本は Linear のプロジェクト [minori_v2](https://linear.app/dooochi/project/minori-v2-30a272d6c662)（ワークスペース `dooochi`、チーム `hirano`）。PR・CI・レビュー・マージは [GitHub手順](../../github.md)。2026-10-28の移行記録は履歴であり、旧HIRANO番号の当時の GitHub 移行先は [対応表](../../github-issue-map.json)。

## v0.5からの主な補完

認証を特定Token方式へ先決せず比較検証する。認証SchemaもDrizzle管理へ統合する。AI原文・編集下書き・最大20版の履歴・共有スナップショットを分ける。所属イベント、同意、サポート許可、招待配信、削除・エクスポート、Usage台帳と枠予約をデータモデルへ追加した。

失敗時の利用者クレジット返却と、実際のProvider原価計上を分離した。二重タップは同一Run、ユーザーの再生成は新Run、内部Fallbackは同一Run内の別Attemptとして扱う。安全上の拒否をモデル変更で回避しない。

個人非共有会話のサポート閲覧は本人承認だけで許可する。園管理者の同意で全職員の本文を読める設計にはしない。保持短縮は既存データにも適用し7日間の警告を置く。バックアップからの復元時にも削除済みデータを再公開しない。

## 残る外部制約・技術検証

| 項目 | 現在の状態 |
|---|---|
| iOS認証方式、SSE切断復旧 | 実機PoC未実施。iOS認証はADR-050でKeychain＋Native HTTP Bridgeを暫定採用（実機未検証）、SSEはADR-052で比較する |
| 仮ドメイン上のUniversal Links | AASAを公開する設計案。実機・TestFlightで適合確認が必要 |
| Apple Developer登録・Team ID・Bundle ID | 値の入力／登録が必要。TestFlight前の依存条件 |
| 認証メールProvider・送信元 | 選定委任済み。実メール到達確認が必要 |
| Q67の退会後共有成果物保持 | **希望は確定、Apple削除要件との整合は保留** |
| AIモデル・料金表・概算原価 | 本版では固定しない。検証時点の実測・公式料金で選定 |

### Q67を無条件承認しない理由

ユーザーの希望は「共有成果物を園へ残し、作成者を退会済み表示にする」。一方、Appleはアカウント削除対象に共有済みのユーザー生成コンテンツも含めている。[S11] 表示名の変更だけで適合するとは断定できない。

希望を勝手に「全削除」に変更せず、外部配布前の解決事項として記録する。園の独立した業務記録として保存する適法性・審査上の扱いを確認するか、仕様変更記録で削除範囲を改める。未解決の間は合成データによる内部検証とし、本番申請準備完了とは判定しない。

## この版に含まれないもの

実行可能なアプリ、実DB Migration、登録済みAppleアカウント、完成済み法務文書、確定モデル価格、取得済みDify DSLは含まない。OpenAPIは設計ドラフトであり、Better Auth自身のAPIとiOS認証方式は採用版・PoCに合わせて生成・検証する。
