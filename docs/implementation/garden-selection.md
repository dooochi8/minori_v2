# 園選択のタブ内保持

HIRANO-378 / REQ-ORG-02・REQ-APP-01・REQ-APP-03 / T-TENANT-01・T-UI-01。

## 契約と設計

同じタブの最後の明示選択だけをversion/userId/gardenIdの一件でsessionStorageへ保存する。サーバーuser_preferences、端末間同期、タブ終了後保持は対象外で、v0.7のサーバー最終選択園は未達のまま残す。保存値は未信頼候補であり、現在Sessionと実organizations応答の本人一致、現在有効Membershipの照合後だけ表示に使う。園名・Role・本文・認証情報・Run等は保存しない。

呼出し側は既存useGardensを変更せず使う。新adapterは`read(userId)`、`write(userId,gardenId)`、`activate(userId)`、`clear(userId)`と認証世代を提供する。Storageの取得からparse・書込・削除まで例外を閉じ込め、書込結果をstored/memory_onlyに分ける。メモリも一件だけで、保存失敗時の通常操作を維持する。

hookは表示recordを本人・認証世代へ結び付け、描画時から不一致readyを隠す。requestの試行世代と認証世代、chooseの表示recordを照合する。refreshのloading/failedを挟んでも同scopeで確認した選択をメモリに保ち、成功した現在一覧へ再照合する。既存toGardenState/selectGardenを再利用し、fallbackを保存しない。URL優先は各consumerの既存実装を維持し、URL閲覧ではwriteを呼ばない。

確定Session終了はoffline-lifecycleの既存成功経路からadapterへ接続する。初期captureTicketは削除しない。同本人activateは保持し、本人変更は旧候補を除去する。clearForLogoutとfinishSameUserLogoutは既存ticket/queue/markerの成否を変えず、現在operationの成功後だけ本人scopeの園候補を削除する。候補削除失敗でIndexedDB cleanup結果を変えない。

候補なしとStorage読取不能を区別する。adapter未activateの初回401でも、確定cleanupの本人をdocument内の失効対象として残す。未知の別本人候補は無条件に物理削除せず、読取が回復した同本人activateで削除を再試行する。物理削除が引き続き拒否されたまま別documentへ移る条件の永続削除は保証しない。成功した一覧照合で候補不在が確定した時は、Storage候補だけでなく同hookの確認済みmemoryも破棄する。通信失敗のmemory保持とは区別する。

document内の本人失効記録は別本人のcleanupで上書きしない。失効対象の集合と全本人失効をメモリだけに保持し、物理removeまたは新しい明示選択のsetが成功した時だけリセットする。set拒否時のmemory_only選択は古い物理候補を置換していないため、旧本人の失効記録を解除しない。永続値は引き続きboundedな一件だけで、失効集合はStorageへ保存しない。

方式は親05:26JST briefで固定、Session接続は05:45JSTに限定追加された。新規設計runnerは許可されず、architectの型・責務・代替案確認を主担当の単一passへ置換する。品質保証は固定版の独立2レビューと実Session/D1/画面検証で維持する。代替の各routeへのSession状態追加は13consumerの専有境界を広げるため不採用。独自Session取得・DOM監視・fetch横取りによるlogout検出は正本を重複させるため不採用。server preferencesはAPI/schema所有と要件判断を広げるため今回不採用。search-firstで既存model/lifecycle/依存を確認し、新依存は追加しない。

## 検証計画

- adapter境界: malformed/未知版/過大/ID/別本人/SSR/Storage getter・get・set・remove拒否。
- lifecycle: 初期capture/同本人復元/本人切替/確定logout/初期401/stale logout/ABA/sameUser回復/Storage拒否。既存offline testを維持する。
- 通常built画面: G378-01〜15。createApp/同D1/R2/実Session、7画面のreload、履歴とdialog、旧実200/401競合、現在所属とRole再検証、HTTP認可、Run等の不変を観測する。
- 固定版独立2review、security-review、pnpm verify、最終head自然CI。動画はGitへ追加せず親へ絶対path/hashを渡す。

初期状態は全項目未実施。結果は専用verification配下と実行出力で追記する。以前の静的診断や4件CSS失敗を今回の合格へ変換しない。固定URL・実機・TestFlight・Provider品質/費用・本番公開は未検証のまま維持する。
