# 09 変更履歴・レビュー対応

日付：2026-10-10／v0.7。v0.6は書き換えず残した。本版は設計文書であり、各行の技術実証は別途行う。判断D-1-1〜D-4-5は仮決定（2026-10-09）、D-1-5・D-3-6・D-3-7・D-3-8・D-3-9・D-3-10、CR-007のD-7-1・D-7-2・D-7-3、CR-008のD-8-1・D-8-2・D-8-3・D-8-4、CR-009のD-9-1・D-9-2、CR-011のD-11-1は仮決定（2026-10-10）で、再検討できる。

## v0.7 レビュー対応

| CR | 論点 | v0.7での対応 | 残る確認 |
|---|---|---|---|
| CR-001 | P0の17件に08の判定条件がない | Phase 0判定対象26件と追加判定条件を08へ追加。Q79の数値は維持し、T-AUTH-02へ長期Token条件を統合。証跡検査はv0.7の08／11のTest ID 26件を照合する | ※提案値は仮。試験は未実施 |
| CR-002 | AI結果の保存先と「下書き」の意味 | ai_run_inputs／ai_run_resultsをP0の正本にし、編集下書きはP1。端末下書きTTLは7日（仮） | purge jobと保持設定UIは未実装 |
| CR-003 | 退園・ロール変更・owner移譲のAPI契約がない | membersの一覧・ロール変更・退園を04へ追加。書込みはアプリserviceのみ。listMembersは非所属・不明な園を404にし、上限128件は※提案値のまま | listMembersは未実装 |
| CR-004 | refused／partialをRun・SSEで表せない | Run.outcomeを追加。SSEは7種のまま。partialはベータで扱わない。精算待ちでもsucceededなら結果を返す | migration 0014とGETの命名・エラー形式は未実装 |
| CR-005 | 索引・表記・証跡が本文と食い違う | 00の正本リンク、01のUX・言語・KPI・サポート許可、03の園間コピー禁止、08と11のT-AUTH-02合格条件、REQ-CONTENT-01の期間、ADR-050とTECH-01、READMEとbacklog、T-AUTH-02証跡を訂正 | 試験は未実施。証跡のstatusはpartialのまま |
| CR-006 | アップロード上限・SSE event・削除tombstone | getRunEventsへevent名とdataキー（runId、sequence、type、status）を書く。initializeUploadをPNG・maximum 5242880にする。03の削除行へ起因を足し、06へ保持期限満了・保持短縮のtombstone再適用を書く | organization_incident_metadataは未追加。削除tombstoneは未実装 |
| CR-007 | 完了範囲にベータ判定が混ざり、予算の単位とAI成功率95%の分母が未定 | 07の今回の完了からベータ判定を外す。1,000円と3,000円は園ごと。サービス全体の緊急上限は月15,000円（※提案値、最終額ではない）。成功率95%はRun単位で、取消・refused・emptyを除く。エラー率1%未満は別指標 | 緊急上限の金額は提案値。ベータ試験は未実施 |
| CR-010 | 招待の再発行、最初のowner、保持の変更者、同意API | 期限切れは同一レコードをpendingへ戻す。保持変更はownerのみ。最初のownerは監査付き運営CLI（スクリプトは未作成）。同意・フィードバックと保持のpreview、発効前取消を04へ追加 | 同意API・保持変更・運営CLIは未実装。expiredからの再送は現行コードが受け付ける |
| CR-008 | 共有物の退園・保持・ダウンロードと、最後のownerのアカウント削除 | 退園後も共有物を残し「退園済み」と表示する。管理はownerとadmin。再入園しても旧共有物の管理権は戻さない。最後のownerのアカウント削除は拒否する。ダウンロードは画像だけ。保持は共有日から園の会話保持期間（既定365日）。解除後は閲覧を止め、30日の取消期間のあと削除する。Shareへ表示と保持の項目を足し、園の共有一覧を04へ追加 | 共有APIは未実装。Q67とApple削除要件は未解決 |
| CR-009 | 編集・履歴・ArtifactのP1 API | 共有元は今の下書き。draft_revisionが食い違えば409。チャット回答はArtifactにしない。saveDraftはcreate_versionで自動保存と明示保存を分ける。会話、メッセージ、下書き、版の取得と、版の復元を04へ追加 | これらのAPIは未実装 |
| CR-011 | ストリーミング切断試験の分割 | T-STREAM-01はSSEの9パターンを各10回（※提案値）。合格は全体で95%以上の最終結果復元。断片の完全再現はT-STREAM-02（P1）に分け、Phase 0の26件には入れない | 試験は未実施。各10回は提案値 |
| CR-012 | AI実行履歴の一覧（listRuns）が04に無く、実装のquery名と日時の形式が会話一覧と違う | 04へ `GET /organizations/{organizationId}/ai-runs`（listRuns）を追加。query名はlistConversationsと同じ `feature`・`from`・`to`・`cursor`、from・toはdate-time。fromは含みtoは含まない。cursorは発行時の条件を含む | 応答のプロパティ名は実装済みのcamelCaseで、D-4-4のsnake_caseとは異なる。エラー本文も小文字のcodeだけで、Errorスキーマと異なる |
| CR-013 | 保持期間の変更画面に要る読取と、previewの「いつ」が04に無い | 04へ `GET /organizations/{organizationId}/retention-policy`（getRetention）を追加。previewの応答へimmediate_countとeffective_atを足す。changeRetentionの受け付けはdata_type=conversationだけと書く。2026-12-05の本人決定で次の3点を追加：(1) 発効は Workers の cron trigger（1時間ごと）で保証し、件数上限つき・再実行で二重にならない適用、監査 change_applied は予約1件につき1回。読込・書込の時点の適用も残すが上限つき。短縮の発効日時を過ぎた分は cron を待たずに読めなくする。(2) 延長も既存データへ適用し、削除されていないデータの期限を起算日時＋新しい日数に延ばす。削除済み・削除処理中は戻さない。previewも延長の影響を返す。(3) 下書きの期限は下書き自身の作成日時から数える（コードは変えず、06のデータ分類に起算日として明記） | AI結果の期限を決める dispatch worker の本番配線は未実装。配線するときは園の現在の保持日数（currentConversationRetentionDays）を使う。入力の purge は延長の発効から適用までの間（通常1時間以内）に旧期限の入力を削除しうる（06の「削除済みは戻さない」の範囲）。大きな園では書き換えが複数回の起動にまたがり、その間は変更・取消ができない |

## 仮決定（2026-10-09）

| ID | 内容 | 仮決定 |
|---|---|---|
| D-1-1 | local証跡を合格根拠に使う範囲 | B。08の判定環境列 |
| D-1-2 | Phase 0にTestFlightを含めるか | A。Xcode実機まで。TestFlightはP1 |
| D-1-3 | T-CONSENT-01のPhase 0範囲 | A。規約・プライバシー同意の記録と撤回。サポート許可はP1 |
| D-1-4 | 追加判定条件 | 承認（仮）。※提案値は仮の数値 |
| D-2-1 | P1のartifactsとai_run_results | A。ai_run_resultsを正本として参照 |
| D-2-2 | Phase 0の結果保持期限 | A。365日＋園の選択 |
| D-2-3 | 端末下書きのTTL | B。7日 |
| D-3-1 | 所属操作の冪等キー | A。bodyのoperationId |
| D-3-2 | owner移譲 | A。2段階。ownerは複数可 |
| D-3-3 | 最後のowner保護のエラー | A。403 MEMBERSHIP_FORBIDDEN |
| D-3-4 | メンバー一覧の見える範囲 | A。owner／adminは全員、memberは自分だけ。メールは返さない |
| D-3-5 | 退園時のmember行 | A。物理削除し、イベントで履歴を残す |
| D-4-1 | refused／emptyの表現 | A。Run.outcome。SSEは7種 |
| D-4-2 | partial | A。ベータでは扱わない |
| D-4-3 | 精算不明中の結果表示 | B。succeededかつreconciliation_pendingで表示 |
| D-4-4 | GET Runの命名 | A。snake_case |
| D-4-5 | Error形式 | A。request_idは任意。codeはUPPER_SNAKE |

## 仮決定（2026-10-10）

| ID | 内容 | 仮決定 |
|---|---|---|
| D-1-5 | 証跡検査の読み取り先 | A。v0.7の08と11を読み、Phase 0のTest ID 26件を照合する |
| D-3-6 | listMembersの404 | A。非所属または不明な園は404。存在を秘匿する |
| D-3-7 | メンバー一覧の上限 | A。128件のまま。※提案値は維持する |
| D-7-1 | 今回の完了にベータ判定を含めるか | A。07から外す。REL-BLOCK-01とQ67は外部ベータ前と申請準備完了前の関門 |
| D-7-2 | 月1,000円／3,000円の単位 | C。園ごと。サービス全体の緊急上限は月15,000円（※提案値、最終額ではない） |
| D-7-3 | ベータのAI成功率95%の分母 | A。Run単位。取消（cancelled）、refused、emptyを除く。エラー率1%未満は別指標 |
| D-3-8 | 期限切れ招待の再発行 | A。同じレコードをexpiredからpendingへ戻し、Token版と7日期限を更新する。revokedとacceptedは再発行しない |
| D-3-9 | 保持期間を変えられる人 | A。ownerのみ |
| D-3-10 | Phase 0の最初のowner | A。監査行つきの運営CLI。該当スクリプトはまだない |
| D-8-1 | 作成者が退園した共有物 | A。残す。表示は「退園済み」。管理はownerとadmin。再入園しても旧共有物の管理権は戻さない |
| D-8-2 | 最後のownerのアカウント削除 | A。受け付けない。先にownerを移すか、園を削除する。連鎖削除しない |
| D-8-3 | 共有物のダウンロード | C。画像だけ。Q12を変更する。共有画面は端末保存分を回収できないと示す |
| D-8-4 | 共有成果物の保持 | A。共有日から園の会話保持期間（既定365日）。解除後は閲覧を止め、30日の取消期間のあと削除 |
| D-9-1 | 共有の元 | A。今の下書き。未保存の内容も対象。保存済みの版だけには限らない。draft_revisionが食い違えば409。snapshotのコピーで、20版を消費しない |
| D-9-2 | チャット回答とArtifact | A。unlimitedの回答はArtifactにしない。共有と編集はフォーム型（mail、seisaku、nurie、illust、youroku）だけ |
| D-11-1 | T-STREAM-01の回数と断片再現の分離 | A。SSEの9パターンを各10回（※提案値）。全体で95%以上復元。断片の完全再現はT-STREAM-02（P1）。Phase 0の26件には入れない |

## 変更管理（v0.7）

CR-001：理由は、Phase 0対象26件のうち17件の合格条件が08に無かったこと。選択肢は08の追加表（採用）と、数値をremote必須へ揃える案（不採用、D-1-1 B）。影響は08、07 G1、03の同時予約、11のREQ-AUTH-02／REQ-PRIV-01／REQ-RELEASE-01、証跡索引のcriterion。費用・プライバシーの新規収集はない。TestFlightをG1から外す（D-1-2 A）。

CR-002：理由は、Phase 0のテキスト結果の保存先が仕様に無く、「下書き」が端末下書きと編集下書きを指していたこと。選択肢はai_run_resultsを正本に残す（採用、D-2-1 A）。影響は03、06、08、04のRun.result。保持期限はコードどおり365日と園の選択（D-2-2 A）。端末TTLは7日（D-2-3 B、仮）。

CR-003：理由は、実装済みのロール変更・退園がAPI契約に無かったこと。一覧は未実装の新規契約。選択肢はbodyのoperationId、2段階移譲、403へ理由を出さない、一覧は権限で絞る、退園行は物理削除（いずれも仮決定の推奨案）。影響は04、03、01、ADR-051、11のREQ-ORG-03。メールアドレスは返さない。

CR-004：理由は、refusedが保存時にfailedへ潰れ、partialを契約で表せず、Runのsettlement_statusが台帳語と食い違っていたこと。選択肢はRun.outcome（採用、D-4-1 A）、partialはベータ外（D-4-2 A）、精算待ちでも結果を見せる（D-4-3 B）、snake_case（D-4-4 A）、request_id任意とUPPER_SNAKE（D-4-5 A）。影響は04、03、ADR-052、core6、11のREQ-AI-04／REQ-API-02。受付不明は終端outcomeにしない。

CR-005：理由は、決定索引の正本、要件の表記、T-AUTH-02の合格条件と証跡が本文およびPR #12と食い違っていたこと。判断は不要。影響は00、01、03のQ50文、08、09のTECH-01、11のREQ-CONTENT-01とREQ-AUTH-02、ADR-050、README、phase0-backlog、evidence-matrix。API・費用・プライバシーの新規収集はない。v0.6は変更しない。

CR-006：理由は、初期上限が実装のPNG 5 MiB（5242880）なのに06と04が画像10MiBのままで、SSEのevent名とdataのプロパティ名が契約に無かったこと。選択肢はコードの値へ合わせる（採用）。resource_typeのorganization_incident_metadataはコードに無いので追加しない。影響は04のgetRunEventsとinitializeUpload、03のdeletion_jobs／deletion_tombstones、06のファイル上限と削除。費用・プライバシーの新規収集はない。画面変更はない。

CR-007：理由は、07だけが今回の完了にベータ判定を含め、月1,000円と3,000円の単位が文書上あいまいで、ベータのAI成功率95%の分母が08に無かったこと。選択肢はベータ判定を外す（採用、D-7-1 A）、予算は園ごとでサービス全体の緊急上限を別に置く（採用、D-7-2 C）、成功率はRun単位（採用、D-7-3 A）。影響は07、03、08、00のQ21、04のUsage説明、Rubricのエラー率、09のCOST-02。REL-BLOCK-01とQ67は実データの外部ベータ開始前と申請準備完了前の関門のまま。月15,000円は※提案値であり最終額ではない。費用・プライバシーの新規収集はない。画面変更はない。

CR-010：理由は、期限切れ招待の再発行、保持期間を変えられる人、Phase 0の最初のownerの作り方、同意とフィードバックのAPIが契約に無かったこと。仮決定A（2026-10-10）は、期限切れは同じレコードをexpiredからpendingへ戻しToken版と7日期限を更新する（D-3-8。revokedとacceptedは再発行しない）、保持期間の変更はownerのみ（D-3-9）、最初のownerは監査行つきの運営CLIで作る（D-3-10）。2026-10-10時点のresendInvitationはexpiredからの再送を受け付け、revokedとacceptedは409である。運営CLIのスクリプトはscripts/にまだない。同意・フィードバックと保持のpreview、発効前取消は未実装の契約である。影響は01、03、04、06、00、09、11のREQ-ORG-01、REQ-ORG-03、REQ-ORG-04、REQ-PRIV-02。画面変更はない。アプリケーションコードとv0.6は変更しない。

CR-008：理由は、作成者が退園した共有物、最後のownerのアカウント削除、共有物のダウンロード、共有成果物の保持期限が文書間で揃っていなかったこと。仮決定（2026-10-10）は、共有物を残して「退園済み」と表示し、ownerとadminが管理する（D-8-1 A。再入園しても退園前の共有物の管理権は戻さない）、最後のownerのアカウント削除を拒否する（D-8-2 A。先にowner移譲か園の削除。削除は連鎖させない）、ダウンロードは画像だけにする（D-8-3 C。Q12を変更する。共有画面は端末保存分を回収できないと示す）、保持は共有日から園の会話保持期間で既定365日とし、解除後は閲覧を止めて30日の取消期間のあと削除する（D-8-4 A）。Issue本文は再入園後の管理権と、共有画面の回収不能表示を書いていない。整理表の採用案がそれを含み、本文と表は矛盾しないので両方を記録した。04のShareへorganization_id、content、file_ids、author_display、created_at、retention_expires_atを足し、GET /organizations/{organizationId}/shared-artifactsを追加する。影響は00のQ12、Q13、Q16、01、03、04、06、core6、09。費用の新規収集はない。画面の文言は仕様に増えるが、このPRは画面を実装しない。アプリケーションコードとv0.6は変更しない。Q67とREL-BLOCK-01は閉じない。

CR-009：理由は、共有の元が今の下書きか保存済みの版か、チャットの回答をArtifactにするか、自動保存が20版を消費するか、履歴と版の取得APIが契約に無かったこと。仮決定（2026-10-10）は、共有するのは今の下書きで、未保存の内容も対象にし、保存済みの版だけには限らない。draft_revisionが食い違えば409にする。共有はsnapshotのコピーで、20版を消費しない（D-9-1 A）。チャット（unlimited）の回答はArtifactにしない。共有と編集の対象はフォーム型の機能だけにする（D-9-2 A）。Issue本文と整理表は同じ判断である。どちらも「フォーム型の6機能」と書く。core6の表はフォーム型がmail、seisaku、nurie、illust、yourokuの5つで、6つ目のunlimitedはチャットである。チャットを除く決定に合わせ、対象はフォーム型の5機能とした。整理表のM-8とM-10は判断不要のAPI追加で、Issue本文はこれを否定していない。saveDraftにcreate_version（既定false）を足す。falseは現在の版を更新し、20版を消費しない。trueは版を作る。Run.artifact_idsとGET /artifacts/{artifactId}を足す。一覧はGET /organizations/{organizationId}/conversations、GET /conversations/{conversationId}/messages、GET /drafts/{draftId}、GET /drafts/{draftId}/versions、POST /drafts/{draftId}/versions/{version}/restore。影響は00、01、03、04、core6、09。費用の新規収集はない。画面は実装しない。アプリケーションコードとv0.6は変更しない。CR-008の再適用とCR-011はしない。

CR-011：理由は、T-STREAM-01の切断パターンごとの回数と、断片を完全に再現する試験の分け方が08に無かったこと。仮決定（2026-10-10、D-11-1 A）は、08「故障注入と並行試験」のSSE 9パターン（送信直後、初期delta、途中、完了直前、完了イベント受信失敗、アプリバックグラウンド、強制終了、30秒超切断、再接続後のcursor再利用）を各10回行う。回数は※提案値。合格は全体で最終結果を95%以上復元し、終端後の認可済みGETでRun.outcomeを取得すること。断片の欠番と重複はT-STREAM-02（P1）で見る。Phase 0の26件には入れない。Issue本文は9パターン各10回とT-STREAM-02への分割を定め、95%とP1とADR-052には触れていない。整理表の選択肢Aは全体で95%を含む。95%は既存のQ79なので維持した。整理表はT-STREAM-02をP1とし、Q79の表へ行を足す。その表のTest列はPhase 0の照合対象なので、T-STREAM-02は08の別表（先頭列はPhase）に置いた。整理表はADR-052も更新対象にする。Issue本文の更新先は08、11、証跡の索引、00、09なのでADR-052は変えない。ADR-052は、断片完全再現と最終結果取得を異なる試験にすると既に書いている。影響は08、11のREQ-API-02、requirements-index、証跡索引のT-STREAM-01、00、09。試験は未実施。画面変更はない。アプリケーションコードとv0.6は変更しない。CR-008とCR-009の本文は変えない。

CR-012：理由は、HIRANO-566 で実装した履歴一覧のサーバー側の絞り込みが04の契約に無く、実装のquery名（`featureId`）と日付の形式（JSTの `YYYY-MM-DD`）が会話一覧（`feature`、date-timeの `from`・`to`）と食い違っていたこと。判断（2026-12-03、本人）は、04へ追記して会話一覧に揃えること。影響は04のlistRunsの追加と、APIと画面の問い合わせの変更（画面はJSTの日付の0時をUTCで送る）。v0.6は変更しない。

CR-013：理由は、HIRANO-567 で保持期間の変更を実装するにあたり、設定画面が現在の日数と予約中の変更を読むAPIと、受け入れ条件の「何件が・いつ削除対象になるか」を示す応答が04に無かったこと。対応（2026-12-03、HIRANO-567 の実装時の追記）は、getRetentionの追加とpreview応答の拡張。影響は04のretention-policyの3操作と、APIと設定画面。v0.6は変更しない。2026-12-05（HIRANO-567、本人決定の反映）：発効を cron trigger で保証し、延長を既存データへ適用し、下書きの起算日を06に明記した。04のpreviewの説明を延長に合わせて直した。

CR-014：理由は、HIRANO-605 で getArtifact を実装するにあたり、04の「そのArtifactを含む共有の可視範囲にいる人」を判定できなかったこと。共有（shared_artifacts）は下書きの本文を写したsnapshotで、元のArtifactを指す列を持たない。共有されるのは編集後の下書きなので、共有を理由に元のArtifact（AIの原文）を返すと、共有していない原文を他の人へ見せることになる。判断（2026-12-09、本人）は、getArtifactを本人のArtifactだけを返す取得口にし、本人以外は共有されていても404とし、共有された内容は既存のgetShareで読むこと。あわせて、同じ取得口群に揃えて04のgetArtifactにTextOrganizationScope（`X-Minori-Organization-Id`）を足し、本人の画像のArtifact（kind: image、file_id）も同じ口で返す。画像はRunの取得と同じく、ファイルが削除・未完了・期限切れなら404にする。影響は04のgetArtifactとAPI。migration、画面、v0.6は変えない。

CR-015：理由は、HIRANO-628 で createExport を実装するにあたり、04に書き出した結果を受け取る操作が無かったこと（createExportはJobを返すだけ）。判断（2026-12-11、本人。HIRANO-628 の実装時の提案を採用）は、getExport（`GET /exports/{exportId}`）の追加。本文は受付時に作って保存せず、配信のたびに所属・役割・保持期限・共有の解除を検査し直して、その時点で見えるデータから作る。03の「受付時だけでなく確定・配信時にも削除状態と所属を検証」を満たし、削除・退園・期限切れ後に作成途中の書き出しを渡さないため。そのため export_jobs は本文（03の表の file 列）を持たず、範囲・形式・Idempotency-Key・所属の状態の版・期限だけを持つ。Jobは受付時点で completed、期限は1時間。保持期限内の結果を持たないRunは書き出さない（履歴一覧のAPIは結果の期限後もRunの行を返すが、書き出しでは「保持期限切れのデータは含めない」を優先した）。退園したメンバーが作った有効な共有は、REQ-CONTENT-04 と同じく「退園済み」としてorganization_managementの書き出しに含める。再入園した本人のown_historyには、保持期限内の退園前のRun・下書きを含め、退園前に作った共有は含めない（REQ-ORG-05 の本人データの復元と、REQ-CONTENT-04 の「退園前の共有の管理権は戻さない」に合わせる）。受付時の所属の状態の版をJobに残し、配信時に役割の変更などで版が変わっていたら403にする。上限（各項目1000件・本文8MB、本人の期限内のJob 20件で429）は※提案値で、期間を分けた書き出しは後続で扱う。影響は04のcreateExportとgetExport、migration（export_jobs）、APIと、AI結果・園の管理の画面。v0.6は変えない。

CR-016：理由は、HIRANO-632 で履歴のタイトル変更・ピン留め・アーカイブ（REQ-UX-01）を実装するにあたり、04に変更の操作と、一覧の並び・絞り込みの定めが無かったこと。対応（2026-12-12、HIRANO-632 の受け入れ条件に従う追記）は、PATCH /ai-runs/{runId}（updateRunHistoryEntry）の追加、listRunsへの `archived` query と、各行の title・pinned・archived の追加（共通の RunHistoryItem スキーマ）。ピン留めは先頭に更新順で並べ、操作でupdated_atを変えない。本人以外・他園は404。データは ai_run_history_preferences に置き、ai_runs の列は変えない。共有物のタイトルは変えない。タイトルの保持（2026-12-13、本人判断。案A）：タイトルには子どもの名前が入りうるため、結果の保持期間と同じ時点で消す。結果は期限後も行が残り見えなくなるだけなので、タイトルも結果の詳細と同じ判定（文字の結果はretention_expires_atと園の短縮予約、画像はartifactsの期限とファイルがreadyで期限内か）で見えなくし、毎時の定期処理でDBからNULLに戻す。結果が期限切れか無いRunへのタイトル設定は409。各行に resultAvailable を返し、画面はfalseの行にタイトル変更を出さない。影響は04、03の対象テーブル、APIと履歴画面。v0.6は変更しない。

CR-017：理由は、HIRANO-633 でホームのAppのお気に入りと並べ替え（REQ-UX-02）を実装するにあたり、04に利用者設定を読み書きする操作が無かったこと。対応（2026-12-12、HIRANO-633 の受け入れ条件「必要な D1 migration と API 契約の追加」に従う追記）は、GET・PUT /user-preferences/home-apps（getHomeAppPreferences、saveHomeAppPreferences）と HomeAppPreferences スキーマの追加。お気に入りのIDを並び順で丸ごと置き換え、存在しないIDや重複は400、本人の設定だけを読み書きする。丸ごと置き換えるため、Idempotency-Keyは形だけを確かめ、別payloadの409判定はしない。データは user_preferences（user_id 主キー、ユーザー削除で連鎖して消える）の home_favorite_app_ids に置き、園の設定や認可とは混ぜない。番号は、CR-015 を HIRANO-628 が、CR-016 を未マージの PR #345 が使うため飛ばした。影響は04、03の対象テーブル、APIとホーム画面。v0.6は変更しない。

CR-018：理由は、HIRANO-655 で、AI結果の一覧の行が「アプリ名・状態・日時」だけで同じ機能の実行を見分けられず、詳細にも日時と入力内容が出ていなかったこと。04の listRuns と getRun は、見分ける手がかりと入力を返していなかった。対応（2026-12-13、HIRANO-655 の受け入れ条件「一覧の各行に、結果を見分けられる手がかり（件名、入力の一部、要約など）が出る」「詳細に日時（と入力内容）が出る」に従う追記）は2点。(1) listRuns の項目へ summary を足す。本人がそのRunへ送った入力（ai_run_inputs）から、機能ごとに決めた欄（mail は返信で伝える要点、seisaku は素材・対象年齢・季節、nurie はテーマ・対象年齢、illust は内容・画風、youroku は学年・今年のエピソード、geki は物語のテーマ・学年・子どもの人数）をつないで80文字までにした見出し。入力の保持期限切れ・削除済み・読めない入力はnull。(2) getRun に query の include=detail を足し、付けたときだけ updated_at（Runの最終更新日時）と input（受付時の入力）を返す。input は result と同じ認可（本人所有・現在の所属）を通ったときだけ返し、保持期限切れはnull。文章Appの作成画面が生成中に繰り返し呼ぶ getRun の応答を大きくしないため、既定では返さない。AI結果の詳細と、同じ読み込みを使う画像Appの作成画面（初回と再取得のときだけ呼ぶ）は include=detail を付ける。入力は本人が自分で送った内容で、06の保持期限と本人のみの閲覧（REQ-CONTENT-01）の範囲を広げない。入力を新しく保存しない。migration はない。影響は04の listRuns と getRun・Run スキーマ、API、AI結果の一覧と詳細の画面。タイトル変更・ピン留め・アーカイブ（REQ-UX-01、HIRANO-632）と、絞り込み・ページングは変えない。v0.6は変えない。

CR-019：理由は、HIRANO-638 で園の新設申請と運営の承認（REQ-ORG-01）を実装するにあたり、04に申請の操作が無かったこと。対応（2026-12-13、HIRANO-638 の受け入れ条件に従う追記）は、GET・POST /organization-applications（listMyOrganizationApplications、createOrganizationApplication）と、OrganizationApplicationInput・OrganizationApplication スキーマの追加。名前は03の organization_applications に揃えた。申請はメール確認済みの本人だけができ、審査中は1人1件。一般の申請の受け付けはサーバー設定（ORGANIZATION_APPLICATIONS=open）で開き、既定は閉じる（ベータは完全招待制）。承認・却下は運営者だけの実装側の操作（GET /ops/organization-applications、POST /ops/organization-applications/{applicationId}/approve・reject）とし、04へは入れず許容表に置いた（GET /ops/overview と同じ扱い）。承認で園を作り申請者をownerにし、audit_logs（organization.application_approved）と operator_audit_logs（ops.organization_application.approve）に残す。却下は理由（1〜500文字）を本人に見せ、operator_audit_logs（ops.organization_application.reject）には理由を入れない。運営者は自分の申請を承認できない（409）。運営の申請一覧の閲覧も operator_audit_logs（ops.organization_application.list）に残す。operator_audit_logs に対象（target_type・target_id）を足した。申請は本人のアカウント削除で消える。承認・却下の通知メールは対象外。影響は04、03の対象テーブル、APIと申請画面・運営画面。v0.6は変更しない。

CR-020：理由は、HIRANO-611 の CP-03 で、getRun・cancelRun の応答（Run スキーマ）に実行した本人が無く、クライアントが自分の側の本人を結果に入れていたため、別タブでログインの本人が替わっても、応答と今の本人のずれを検出できなかったこと。判断（2026-12-15、本人。HIRANO-705）は、Run スキーマに user_id（必須）を足し、クライアントは organization_id と同じく今の Session の本人と照合して、違えば identity mismatch として表示しない。user_id は本人所有の認可を通った応答だけに入り、本人以外へは返らないため、見える範囲は広げない。migration はない。影響は04の Run スキーマ、API、AI結果の詳細と文章・画像Appの作成画面の読み込み。listRuns（RunHistoryItem は既に userId を持つ）と v0.6 は変えない。

CR-021：理由は、HIRANO-629 で評価と本文の提供（REQ-PRIV-04、T-FEEDBACK-01）を実装するにあたり、04の submitFeedback が rating と consent_id の両方を必須にしていて「評価だけ（本文を送らない）」を表せず、評価の対象（どのAI結果か）を書く欄も無かったこと。判断（2026-12-16、本人。HIRANO-697 の案A）は、要求に run_id（必須）を足し、consent_id を任意（省略またはnull）にし、応答の consent_id を null 可にすること。同意は既存の createConsent（purpose quality_improvement、resource_scope は run_id）で記録し、その ID を渡す。実装で決めた評価の尺度は2段階で、1が「役に立った」、-1が「よくなかった」。本文の提供は -1 の文章の結果だけとし、提供した時点の本文の写しを feedback_submissions（migration 0032）に残す。写しは元の結果の保持期限や編集と切り離し、提供から90日で定期処理が消して、その同意も撤回する。同じ同意で送り直しても期限は延ばさない。園の保持期間の短縮・退園では短くならない（06の保持期間に追加。評価の行は本文を含まず、アカウントの削除まで残す）。品質改善の同意を撤回すると、その同意で残した写しを即時に消し、評価は残す。この撤回ではログアウトしない。同じ結果への評価は本人ごとに1件にまとめ、最後の送信で置き換える（評価だけを送り直すと写しも消え、その結果へのほかの有効な品質改善の同意も撤回する）。他人の結果、現在所属していない園の結果は評価も提供もできず404。品質改善の同意は本人の結果で現在所属している園のものにだけ記録でき（それ以外は404）、本文を提供できない結果では409、規約・プライバシーに同意していないと403、版が古いと409。submitFeedback の Idempotency-Key は形式だけを確かめる。画像の結果は評価だけができる（写しの保存はR2の扱いが要るため対象外）。提供された写しを運営が使う仕組みとサポート閲覧の許可は対象外。影響は04の submitFeedback・createConsent・withdrawConsent の説明、03の feedback_submissions、06の保持期間、APIとAI結果の詳細の画面。v0.6は変更しない。

CR-022：理由は、HIRANO-730 でアプリ内のアカウント削除（REQ-PRIV-03、T-DELETE-01、App Review Guideline 5.1.1(v)）を実装するにあたり、削除依頼中の限定Sessionで本人が自分の依頼IDと取消期限を知る読み取りの操作が04に無く、再認証・取消の本人確認・Q67が未決だったこと。判断（2026-12-16、本人）は、Q67は退会者が園へ共有した成果物も30日後に消す、再認証はSessionを作ってから数分（5分）以内のログインとみなす暫定方式、取消は依頼時に全Sessionを失効し、パスワード（2段階認証が有効なら2段階認証も）で再ログインして出る限定Sessionで行う（取消すと同じSessionが通常に戻る）、の3点。対応は、04に listDeletionRequests（GET /deletion-requests）と DeletionRequest・DeletionRequestList スキーマを足し、requestDeletion・cancelDeletion の説明に実装の決まりを書いたこと。いまは scope account だけを受け付ける（organization・conversation は400）。依頼中のアカウントは user_account_states の deleted で表し、本人のデータを本人にも管理者にも返さない。取消期限を過ぎたら毎時の定時処理が D1 の行と R2 のオブジェクトを消し、deletion_tombstones に記録する（migration 0033 の deletion_jobs・deletion_tombstones）。影響は04、03の deletion_jobs／deletion_tombstones と共有物の記述、06の削除・復元とREL-BLOCK-01、00のQ67・D-7-1、01のREQ-CONTENT-04、07のREL-BLOCK-01、APIと設定画面・削除依頼中の画面。v0.6は変更しない。

CR-023：理由は、HIRANO-733 で外部AI（Google・Anthropic）へ入力を送ることの説明と許可（App Review Guideline 5.1.2(i)、06の外部AI送信説明）を実装するにあたり、consent_records の purpose に外部AI送信が無く、AI受付が許可の有無を見ていなかったこと。判断（2026-12-16、本人）は、許可は登録時の規約同意とは別に AI を初めて使うときに取る、送り先は事業者名（Google・Anthropic）で書く、免責の文言は「AIの結果は下書きです。使う前に内容を確かめてください。医療の診断、法的な判断、緊急時の対応の代わりにはなりません。」の3点。対応は、04の createConsent・Consent の purpose に external_ai を足し（resource_scope は ai_providers、consent_version は説明の改訂日と送り先の組）、createFormRun・regenerateRun に 403 EXTERNAL_AI_CONSENT_REQUIRED を足したこと。規約・プライバシー以外の同意の記録には、規約・プライバシーへの現在の同意を要る。送り先が変わると版が変わり、許可を取り直す。migration 0034 で consent_records の purpose の CHECK に external_ai を足す（feedback_submissions の行は作り直しの前後で保つ）。影響は04、06の外部送信と同意、作成画面6つ・設定画面・プライバシーポリシーの仮文書。v0.6は変更しない。

CR-024：理由は、HIRANO-630 で週次利用園数と成果物の再利用率（REQ-MEASURE-01、T-KPI-01）を本文なしで数えるにあたり、04に画面のコピーを記録する操作が無く、合成データ・運営の試験の園を集計から外す印も無かったこと。判断（2026-12-16、本人。HIRANO-697 の推奨どおり）は、コピーは画面から event copy と artifact_id と園のヘッダーだけを送る専用の操作にする、テスト園の印は organization_states の is_test（既定 false）を監査つきの運営 CLI でだけ付ける、保存は createVersion つきの明示保存だけを数える、の3点。対応は、04に recordUsageEvent（POST /usage-events、204）を足し、保存と共有は既存の操作の中で記録する。migration 0035 で artifact_usage_events を作り、organization_states に is_test を足す。再利用率は文章の App だけで数え、コピー・保存・共有の記録がない画像の App は利用園数にだけ入れる（実装時の解釈で、本人確認待ち）。影響は03、04、作成画面のコピー。v0.6は変更しない。

CR-025：理由は、HIRANO-750 で06の「Usage／監査 本文なし730日」の期限での削除を実装するにあたり、対象の表が決まっておらず、利用枠と原価の帳簿（usage_ledger）は削除できないようトリガーで固めてあったこと。判断（2026-12-17、本人）は、帳簿（usage_ledger・usage_ledger_quantities・usage_event_receipts）は原価の証拠として残し、730日では消さない。対応は、成果物の利用記録（artifact_usage_events）・園の監査ログ（audit_logs）・運営の監査ログ（operator_audit_logs）のうち、記録から730日を過ぎた行（ちょうど730日の行は残す）を毎時の定時処理で上限つきで消す。migration と04は変えない。影響は03、06、定時処理。v0.6は変更しない。

CR-026：理由は、HIRANO-722 で API ファザーが、AI実行履歴の一覧（listRuns）の 400・401・403・503 の本文が小文字の code だけで message が無く、Errorスキーマ（UPPER_SNAKEのcodeとmessage）に合わないことを見つけたこと。04の listRuns の説明はその既存実装を例外として書いていたが、Errorスキーマの説明は「小文字codeを返す実装は契約に合わせて直す」としている。対応は、エラー本文を Error に合わせ、code を INVALID_ORGANIZATION_ID、INVALID_HISTORY_QUERY、VERIFIED_SESSION_REQUIRED、HISTORY_ACCESS_DENIED、HISTORY_UNAVAILABLE にし、message と request_id を付ける。状態コードと判定の順は変えない。履歴の成功応答は件数と各項目の長さの検査で上限が決まるため、結果用の応答サイズ上限（RUN_PAYLOAD_TOO_LARGE）を通さない。画面は状態コードだけを見ているので変更なし。migration は変えない。影響は04の listRuns の説明と実装文書（ai-run-domain.md）。v0.6は変更しない。

CR-027：理由は、AI の API キーを園ごとに持つ方式にすると本人が決めたこと（2026-12-27）。それまでの v0.7 にキーの持ち主の記述はなく、実装は全園共通の Worker Secret（`GEMINI_API_KEY`）1つで、Claude は未接続だった。判断（2026-12-27、本人）は、園が自分で Claude と Gemini を契約してキーを登録し、請求は各園にする、設定画面に登録欄を置く、キーは暗号化して DB に置き、暗号化の鍵は Worker の Secret にする（D-27-1、D-27-2）、園ごとの月の線は既定の額のまま owner が変えられるようにする（D-27-9）。残りの論点は、付けたおすすめのとおりに本人が承認した（2026-12-28、D-27-3〜D-27-8、D-27-10〜D-27-13）。対応は、01に REQ-AI-05、02に ADR-054、03に organization_ai_credentials と園の契約での金額の扱い、05に使うキーと昇格先の制限、06にキーの扱い・保存期間・復旧、07に園の事前準備、10に S15〜S21 を足したこと。04の契約・migration・`requirements-index.json` と11の表への登録は、実装の PR（HIRANO-810）で行う。費用は、AI の料金の支払い手が運営者から園に変わる。プライバシーは、入力の扱いが園と事業者の契約で決まるようになり、新しく園のキーを預かる。Phase 0 の26件の判定条件は変えない。画面と文面の変更は後続のイシュー（HIRANO-811、HIRANO-815）。v0.6は変更しない。

CR-027 の続き（2026-12-28、HIRANO-814）：D-27-9 と D-27-13 の線を実装したのに合わせ、03に線の数え方・止める対象・額の範囲と organization_cost_lines を、04に `PUT /organizations/{organizationId}/cost-lines` と Usage の cost_lines を足した。停止の額の上限は、本人が10,000円に決めた（D-27-14）。Usage の expensive_operations_paused は実装が無く、cost_lines の reached で分かるので外した。

CR-027 の続き（2026-12-28、HIRANO-831）：理由は、App Review Guideline 3.1.1（機能を開くのに独自のキーなどを使わせない）で断られるおそれがあること。選択肢は、アプリにも登録欄を残すか、外して Web だけで登録するかで、本人が外すと決めた（D-27-15）。対応は、00の D-27-2、01の REQ-AI-05、07、ADR-054 への追記と、アプリの設定画面の変更。04の契約・データ・費用・プライバシーは変えない。

CR-028：理由は、HIRANO-637 で期限つきのサポート閲覧許可（REQ-PRIV-01、T-CONSENT-01）を実装するにあたり、04の createSupportGrant の resource_type にある conversation の実体（会話の保存と API）がまだ無く、本人が見せたいのはAI結果だったこと。判断（2026-12-28、本人）は、conversation を ai_run に置き換える。対応は、04の enum と説明の置き換えと、06の表の注記。許可できる人の決まり（個人のものは本人だけ、共有と園の設定は owner／admin）は変えない。会話の API を作るときに、会話を対象へ足すかを改めて決める。migration 0043 で support_access_grants・support_access_grant_resources を足し、operator_audit_logs に許可の ID を足した。上限（1回20件、有効な許可は1人20件、最長7日、相談の内容500文字）と画面・監査の決まりは [運営画面](../../ops-console.md) に置く。影響は04、06、運営画面、AI結果・共有・設定の画面。費用は増えない。v0.6は変更しない。

CR-028 の続き（2027-01-01、HIRANO-942）：理由は、相談の内容の保存期間が決まっていなかったこと。判断（2027-01-01、本人）は、許可が終わって90日後に消し、許可の記録は残す。「終わって」は期限と取り消しの早いほうと読む（実装者の解釈）。対応は、03の reason と06の保存期間の表への追記、migration 0044 で reason をNULL可にしたこと、毎時の定時処理での消去、プライバシーポリシーの第6項・第7項・第8項。04の契約は変えない。費用は増えない。v0.6は変更しない。

2026-10-10：listMembersへ404を足し、一覧上限128は※提案値のまま維持し、証跡検査の読み取り先をv0.7へ移した（D-3-6、D-3-7、D-1-5）。未検証結果を合格済みとしない。この改訂の作成時、`./scripts/linear` は実行環境に無く、Linear Issueは未起票である。

2026-10-16：unlimited（chat、画面名 minori AI、`/ai/unlimited`）は将来の候補。直近はやらない（HIRANO-477）。core6の表の行、T-FEAT-05、D-9-2、04の会話APIは残す。REQ-APP-02の直近の検証順から外す。G2、ベータ合格、T-APP-02の直近は mail、seisaku、nurie、illust、youroku の5機能。以前の文言「6機能」「外部ベータは6機能」は履歴。直近の信頼性試験はテキスト3App（mail、seisaku、youroku）各500回程度、画像2App（nurie、illust）各100回程度。以前の計画はテキスト4App各500回程度。mail、seisaku、nurie、illust、yourokuの機能記述は変えない。v0.6とアプリケーションコードは変えない。Issueの状態は変えない。SHA256SUMS.txt と requirements-index.json の T-APP-02 を同じ内容へ合わせる。

2026-12-07：HIRANO-593。2026-12-04の打ち合わせ（旧minoriの21アプリの採否）を受けて、本人が3点を決めた。(1) 最初のリリース（初回外部ベータ）は mail、seisaku、nurie、illust、youroku に geki（劇脚本メーカー）を加えた6つ。minori AI（unlimited）は次のリリースに回す。illust は本人が残す・外すを明示しなかったため、v2に既にあることから最初のリリースに含め、出し方（絵本系か、イラスト素材か、かわいい絵か）は要検討のままとした。(2) 「あった方がいい」8つの着手順は、お便り→保護者電話対応→ヒヤリハット報告→保育あそび提案→発達特性サポート→絵本ソムリエ→モンテ流言葉変換→園マニュアルAI。園マニュアルAIはRAGが必要で、Phase 0合格前に広げない対象なので最後にした。以前のPhase 2／3の区分けは履歴としてREQ-LATER-01に残した。(3) 対応端末は最初はWeb（スマホのブラウザを含む）とiOS。Androidアプリは後回しにし、Androidの利用者はWebで使う。「スマホのブラウザを含む」は、iPhoneのSafariとAndroidのChromeと解釈した。AndroidのChromeはP1のリリースマトリクスで確認し、Phase 0のT-PLAT-01の判定条件は変えない。REQ-LATER-01の「その後の候補」（mental、harassment、skillup、keihi、text、mendan）は、HIRANO-593の本文にある打ち合わせの整理表（優先度を下げる、結論なし）から写した。後続15機能は、8つ、その後の候補6つ、unlimitedの合計。影響は01のREQ-APP-02、REQ-PLAT-01、REQ-LATER-01、11と requirements-index.json の同じ3行、07のG2とベータ節、08の「Core 6以降」、core6の注記とFeature別テスト、evaluation-rubric、dify-inventoryのPhase列、00。信頼性試験の計画はテキスト3Appからgekiを加えたテキスト4App各500回程度に変えた。gekiの機能仕様（core6の行）、テストID、フォーム型かどうか（03とcore6の共有・編集の対象）はHIRANO-594で定める。04の契約、v0.6、アプリケーションコードは変えない。試験は未実施。

2026-12-09：HIRANO-616。劇脚本メーカー（geki、`/ai/geki`）をフォーム型として仕様に足した。入力6項目、固定の項目を持つ出力、固有受入条件4点はcore6のgekiの行に定め、テストIDはT-FEAT-07とした。入力と出力は本人が推奨案で確定した（2026-12-09）。項目はv1（`minori`の`/ai/geki`）と同じ6つで、v1との違いは、子どもの人数を自由入力から1〜40の整数にしたこと、配役の希望を必須から任意にしたこと、台本の長さの表示から括弧の補足を除いたこと。Difyへ送る値はDify資産の取得後に確定する。出力のSchemaの実ファイルはPoC後に作る。D-9-2の共有と編集の対象（フォーム型）にgekiが入る。03とcore6の共通UXはフォーム型を列挙せず、core6の表でUIがformの機能と定義し直した。影響は01のREQ-APP-02の注記、core6、11の個別AI App試験、03、00のD-9-2、04のfeatureのenum（listConversations、listRuns、createFormRun、Draft）。04のうちlistRuns、createFormRun、Draftは実装済みで、まだgekiを受け付けない（`apps/api/src/domain/ai/feature.ts`のAI_FEATURE_IDS、`packages/db/drizzle/0020_omniscient_misty_knight.sql`のdraftsとshared_artifactsのfeature_idのCHECK）。これらと評価計画スクリプト（`scripts/core6-eval`）はHIRANO-617〜620で合わせる。アプリケーションコードとv0.6は変えない。試験は未実施。

2026-12-09：HIRANO-393。本人がiOS認証の暫定方針としてKeychain＋Native HTTP Bridgeを選んだ。ADR-050へ「暫定採用・実機未検証」として理由、暫定方式の形、参照するライブラリ版（Better Auth 1.7.5、Capacitor 8.5.2）、残存リスク、本採用までに残るものを書いた。02のREADMEの状態・iOS transport・Fallbackの文、v0.7 READMEの現状表、06のiOS方式の文、ADR-052のSSE transportの文を合わせ、10へS14（Capacitor `server.url`）を足した。3方式の同一条件による実機比較は未了で、前提のHIRANO-389（実機起動）とHIRANO-383（固定URL）は同日に成立したが、認証は試していない。固定URL上の登録→メール確認→ログインはHIRANO-387（メール配送）待ち。HIRANO-393の完了条件は満たしていない。v0.6、04の契約、アプリケーションコードは変えない。試験は未実施。

2026-12-29：HIRANO-837。2026-12-28 22:59 JST に本人（平野紀仁）が決めた最初のリリースの範囲（HIRANO-835）を写した。理由は、本人が9つのApp（denwa、otayori、hiyari、kotoba、hattatsu、asobi、ehon、manual、unlimited）を必須にしたこと。「必須」を「最初のリリースに含める」と読んで本人に伝え、23:02 JST に「OK」の返事をもらった。最初のリリースは mail、seisaku、nurie、illust、youroku、geki と合わせて15、後続の候補は mental、harassment、skillup、keihi、text、mendan の6つになった。

HIRANO-837の前の決定との関係：HIRANO-593（2026-12-07）の「最初のリリースは6つ、minori AI は次のリリース、残り8つも最初のリリースの後にこの順で着手」を置き換える。HIRANO-593のうち対応端末（REQ-PLAT-01）と、illustの出し方が要検討であることは変えない。HIRANO-477（2026-10-16）の「直近はやらない」もこれで終わる。Core 6は2026-12-07に決めた6つの名前として残し、範囲を指していた所は「最初のリリース」に言い換えた。dify-inventoryのPhase列は、2026-12-07からは unlimited が「次のリリース」、denwa、otayori、hiyari、kotoba、asobi が2、hattatsu、ehon、manual が3で、それ以前は unlimited が1、geki が2だった。

HIRANO-837の影響：01のREQ-APP-02、REQ-APP-04の主語、REQ-LATER-01、REQ-AI-05の注記。11と requirements-index.json の REQ-APP-02・REQ-LATER-01、11のREQ-RAG-01とT-FEATの注記。07の完了範囲・G2・G4・ベータ・申請前チェック。08の「最初のリリースの受入」と除外の注記。05のREADME・core6・dify-inventory・evaluation-rubric。00。ADR-053、03、06の呼び名と注記。v0.7のREADME、`docs/requirements/README.md`、`docs/beta-readiness.md`（G2の説明とBR-48）。

HIRANO-837で変えないもの：Phase 0の26件の判定条件と除外、G1の後にCore 6へ着手する決まり、REQ-RAG-01、園マニュアルAIをPhase 0合格前に広げない決まり、発達・メンタル・法律系の機能に公開前の検証を足す決まり、Core 6の評価の件数、データ・プライバシーの決まり、04の契約、v0.6、アプリケーションコード。`scripts/core6-eval` の対象も6機能のままで、説明の「最初のリリース」は増やした9つの件数が決まったときに直す。

HIRANO-837の時点で未定のもの：増やした9つの評価の件数と費用（見積もりと本人の OK のあとに決める）、発達特性サポートを公開前に誰がどう検証するか、後続の候補6つの着手順。増やした9つの入力・出力・安全の決まり、使うキーと事業者、試験は、HIRANO-850（7つ）、HIRANO-871（unlimited）、HIRANO-884（manual）で書く。試験は未実施。

2026-12-29：HIRANO-850。2026-12-28 23:55 JST に本人（平野紀仁）がカードで決めた3つを写した。(1) otayori、denwa、hiyari、asobi、hattatsu、ehon、kotoba を、案の入力と出力のフォーム型で作る。旧minoriの使い方（denwaはフォームとチャット、ほかの6つはチャット）から変えることと、04のfeatureの一覧に7つのidを足すことを含む。理由は、編集・保存・共有がいまある仕組みで動き、チャットの返事は今の決まり（D-9-2）では保存も共有もできないこと。(2) hattatsu は、名前と診断名を入れないよう案内し、送る前に確認を出し、共有は園長と管理者だけにする。(3) ehon の本が実在するかは、Claudeのウェブ検索で確かめる。選ばなかった案は00の HIRANO-850 の表に書いた。

HIRANO-850の影響：core6の表の7行と「増やした7つの決まり」、11の T-FEAT-08〜14、01の REQ-APP-01・REQ-CONTENT-03・REQ-AI-03・REQ-AI-05、05のREADMEの検索と Provider の割り当て、06の送信前の確認と作成画面の免責文、00の D-9-2 と HIRANO-850 の表、10の S25、v0.7のREADME。D-9-2の共有と編集の対象（フォーム型）に7つが入る。費用は、7つのAIの料金と ehon の検索の料金（1,000回10ドルと、検索で増えるトークンの分。10の S25）が、園のClaudeの契約に請求される。プライバシーは、hattatsu で要配慮個人情報に当たることがある入力を扱う。ehon では、入力から作った検索の言葉が検索に使われる。検索の言葉がどこへ渡るかと、06の送り先の説明で足りるかは、HIRANO-642 で確かめる。

HIRANO-850で決まっていないこと：core6の「増やした7つの決まり」の末尾に書いた。

HIRANO-850の04：feature の enum（listConversations、listRuns、createFormRun、Draft、ホームのお気に入りの入力と応答）に7つのidを足した。形は変えていない。hattatsu の共有を owner・admin 限定にすることは、共有の visibility に administrators がもうあるので、形を変えずに書ける。7つのidは、実装の機能一覧（`apps/api/src/domain/ai/feature.ts` の AI_FEATURE_IDS、`packages/contracts/src/features.ts` の CORE6_FEATURES）に入るまで受け付けない。今の実装では listRuns、createFormRun、お気に入りの保存が400を返す。登録と、DBのfeature_idのCHECKは HIRANO-851、各Appは HIRANO-838〜844 で合わせる。

HIRANO-850で変えないもの：アプリケーションコード、migration、v0.6、Phase 0の判定条件、評価の件数と費用（未定のまま）、`scripts/core6-eval` の対象、unlimited と manual の仕様（HIRANO-871・884）。hattatsu を公開前に誰がどう検証するかも未定のまま。T-FEAT-08〜14の試験は未実施。

2026-12-29：HIRANO-884。2026-12-29 14:18 JST に本人（平野紀仁）がカードで「おすすめの5つで始める」を選んだので、園マニュアルAI（manual）の要件と04を合わせた。理由は、設計書（HIRANO-853、`docs/implementation/manual-rag.md`）の5つの問いに答えが出て、「Phase 0 の合格前に広げない」「最後に着手する」という決まりと食い違ったこと。(1) 質問に合いそうな10ページを探して Claude に渡し、15ページくらいまでの園では全部渡す。(2) スキャンは Claude の Haiku で読み、管理者が確かめてから公開する。(3) 質問1つに答え1つで、文書に無ければ「園のマニュアルには見つかりませんでした」とだけ出す。(4) Cloudflare は無料のまま作り、1日の枠の5割を使ったら相談する。(5) 作るのは先に始め、園に開くのは G1 と T-RAG-01 の合格のあと。選ばなかった案は00の HIRANO-884 の表に書いた。G1 に合格したという意味ではない。

HIRANO-884の影響：`05-ai-feature-specs/manual.md` を足した（仕様の正本）。01の REQ-LATER-01・REQ-RAG-01・REQ-AI-05・REQ-CONTENT-03、03の5つの表と「園マニュアルの文書」・停止の線、05の README と core6、06の外部送信・保持期間・復旧・ログ、07、08の Phase 0 の除外と「T-RAG-01の合格条件」、10の S26〜S28、11の REQ-RAG-01 と T-FEAT-15、00、v0.7のREADME。ほかに `docs/development.md`、`docs/phase0-backlog.md`、ルートの README の「Phase 0 合格前に広げない」の一覧から園マニュアルAIを分けた。費用は、質問の言い換え・答え・スキャンの読み取りの料金が、園のClaudeの契約に請求される。見積もりは設計書にある。プライバシーは、園の文書のページとスキャンの画像を新しく Claude へ送り、職員が送った質問を90日預かる。

HIRANO-884の04：文書の一覧・登録・差し替え・公開・見せる範囲の変更・削除・取り消し、文字の確認と保存、スキャンの読み取り、原本の取得、管理者への質問の18の操作と、答えの形（ManualAnswer）を足した。原本の確定と、公開していない版を捨てる操作は、設計書に無かったが、登録をやり直す道が無くなるので足した。feature の enum のうち、listRuns、createFormRun、ホームのお気に入りの入力と応答に manual を足した。会話を続けないので listConversations には足さず、編集の対象でないので Draft にも足していない。見せられない答えは、ManualAnswer の withheld で理由だけを返す。manual の答えは Artifact にせず、本文の提供を断る。08 の T-RAG-01 の表には、設計書の11行に、記録の無い答えと、職員が開く原本の2行を足した。どれも未実装で、`tests/api-contract-routes.allowlist.json` に載せた。実装は HIRANO-886〜898。

HIRANO-884で決まっていないこと：manual.md の「決まっていないこと」に書いた。設計書に無かった6つの決まりは、2026-12-29 19:19 JST に本人が決めた（00の HIRANO-884 の節）。

HIRANO-884で変えないもの：アプリケーションコード、migration、v0.6、Phase 0 の26件の判定条件と除外、評価の件数（未定のまま）、`scripts/core6-eval` の対象、unlimited の仕様（HIRANO-871）、00の過去の回答の行。11の REQ-RAG-01 の Phase 列は P3 のまま残し、HIRANO-886 で直す（理由は11に書いた）。T-RAG-01 と T-FEAT-15 の試験は未実施。

2026-12-30：HIRANO-642。2026-12-30 08:49 JST に本人（平野紀仁）が、園の今月の額が停止の線に達したら、いつも検索する ehon（絵本ソムリエ）も止めると決めた。理由は、03の「文章の機能は止めない」と「検索は止める対象に加える」が、文章で検索もする ehon では食い違っていたこと。

HIRANO-642の影響：03の停止の線の2項目、core6の ehon の決まり（決まっていないことの一覧から1つ減った）、00。費用は、検索の料金（1,000回で10ドルと、結果を読むトークン）を原価の台帳と受付のときの予約に入れる。検索の料金と結果は、園のClaudeの契約に請求される。プライバシーは、出典（URL・題・取得時刻・引用した箇所）を結果の本文と一緒に保存し、同じ期限で消す。APIの契約（04）、migration、画面の文は変えない。

HIRANO-642で決まっていないこと：検索の言葉がAnthropicの先の検索の事業者へ渡ることを、06の外部送信と利用者への説明に書き足すか。調べた結果はHIRANO-642に残した。

2026-12-30：HIRANO-871。2026-12-29 14:18 JST に本人（平野紀仁）がカードで「おすすめの5つで始める」を選んだので、minori AI（unlimited）の要件と04を合わせた。理由は、設計書（HIRANO-852、`docs/implementation/unlimited-chat.md`）の5つの問いに答えが出て、途中の文章を見せない決まり（D-4-2）、Checkpoint と要約を作る決まり、入力に画像を含む表と食い違ったこと。(1) Durable Objects で実行し、画面が約1秒ごとに続きを取る。(2) Haiku 5.5 で始め、相談30問で Sonnet 5.6 と比べ、足りなければ替える。(3) 直近の約16やりとりまで送り、要約は作らない。(4) 検索は最初のリリースに入れ、画像の添付は次のリリースにする。(5) 1人月300回、そのうち検索を使う返事は30回まで。選ばなかった案は00の HIRANO-871 の表に書いた。

HIRANO-871の影響：`05-ai-feature-specs/unlimited.md` を足した（仕様の正本）。core6の unlimited の行と共通UX、05の README（検索、履歴、Provider選定）、01の REQ-CONTENT-01・REQ-UX-01・REQ-AI-03・REQ-AI-05、ADR-052、03の表（会話・やりとり。`messages` と Checkpoint は作らない）と終わり方・取り消しの数え方・停止の線・月の回数・Claude の精算の書き方（実装に合わせた）、06の外部送信・免責文・保持期間・削除・復旧・ログ、08の「チャットの切断の試験」、10の S29（会話とやりとりの表は P0 から P1 に移した。Phase 0 では作らないため）、11の T-FEAT-05 の合否、00。費用は、返事と検索の料金が園のClaudeの契約に請求される。見積もりは設計書にある。プライバシーは、同じ会話の直近のやりとりを、送るたびに Claude へ送る。

HIRANO-871の04：`GET /ai-runs/{runId}/partial`（getRunPartial）を足した。createTurn に4,000文字の上限と断る条件を書き、画像の `file_ids` は次のリリースまで外した。createConversation から `title` を外した（題名は最初の発言から付ける）。Conversation に最後の発言の日時を足した。発言の一覧（listMessages、`GET /conversations/{conversationId}/messages`）は、やりとり1組を1件で返す listTurns（`GET /conversations/{conversationId}/turns`）に替え、作成日時・状態・出典と、AIに送った範囲の始まり・検索できなかった理由を足した。本人の残りの回数と、いま検索できるかを返す getChatAllowance を足した。画面に出すと決めたことを、取る方法が契約に無かったため。`scope: conversation` の削除と取り消しを、パスワードの再入力なしで受け付ける形にし、削除の依頼の一覧に会話を足した。チャットの Run は listRuns に並べず、履歴の整理・再生成・評価・コピーの記録・下書き・共有は404、本文提供の同意は409にした。会話の操作は未実装で、`tests/api-contract-routes.allowlist.json` に載っている。実装は HIRANO-873〜882。

HIRANO-871で決まっていないこと：unlimited.md の末尾に書いた。設計書に無かった6つの決まりは、2026-12-30 19:39 JST に本人がカードで決めた（00の HIRANO-871 の節）。

HIRANO-871で変えないもの：アプリケーションコード、migration、v0.6、リリースの範囲（HIRANO-837で済み）、Phase 0 の26件の判定条件、評価の件数（未定のまま）、00の過去の回答の行。T-FEAT-05 と「チャットの切断の試験」は未実施。

## v0.6（2026-09-21）

日付：2026-09-21／v0.6。入力はv0.5、同レビュー、Q61〜Q81の最新回答。旧ファイルは変更せず残した。現在の成果は設計文書であり、各行の技術実証は別途行う。

| レビュー論点 | v0.6での対応 | 残る確認 |
|---|---|---|
| P0-01 Ready表記 | Product Decision Baseline／Phase 0 Candidateへ変更、配布Gateを分離 | PoC未実施 |
| P0-02 iOS認証 | ADR-050で3方式・不変条件・実機試験を定義 | Cookie／Bridge／短命Tokenの方式選定 |
| P0-03 Migration | Drizzle正本、D1 batchの制約と原子性検証を追加 | 実際のPlugin・Adapter・SQLで実証 |
| P0-04 不足データ | 所属イベント、編集版、共有snapshot、同意、許可、配信、削除、Export等追加 | 実SQLの作成・制約テスト |
| P0-05 Usage二重正本 | append-only台帳、Attempt、枠予約、投影、失敗時の実原価を分離 | 並行・請求照合試験 |
| P0-06 API重複 | chat turnsとform runs、SSE read-only、冪等性、dispatch責務 | Transport／永続実行PoC |
| P0-07 削除とBackup | 本体削除・Backup失効を区別、復旧時tombstone再適用 | Q67のApple整合未解決 |
| P0-08 Offline範囲 | テキスト・選択値のみ、ファイル再選択、端末の残存リスクを明記 | 実機消去・再送試験 |
| 招待状態 | メール指定1回7日、再送旧Token失効、配送と参加を分離 | メールScanner／Provider失敗試験 |
| モデル昇格 | 機械的エラーだけ、安全拒否は再実行しない | Feature Fixture検証 |
| 評価の分母 | 単独評価／Rubric原案、内容品質と信頼性・Mockを分離 | Rubric承認と実試験 |
| 過剰Phase 0 | テキストAI1機能、RAG・Push・決済・移行ETL除外 | 切断復旧の最小実行基盤のみ選定 |
| 文書重複 | 所管別に分割、決定索引と要件追跡表 | 実装変更時の継続運用 |

## 特に変更した解釈

Q63の独自指定をAへ丸めていない。Webの仮ドメインを許容し、iOS実機・TestFlightを完了条件へ入れ、本番App Store審査提出は除外した。外部TestFlight審査とApple登録を不要とは書かない。

Q70はDではなくA。メール指定・1回限り・7日・再送。将来共有リンクを自動追加する予定にはしない。

Q77はBではなくA。評価者は平野氏のみ。現場職員・専門家が評価したとは記録しない。

## 追加の重要リスク

| ID | 内容 | 対応・判定時点 |
|---|---|---|
| REL-BLOCK-01 | 退会後共有保持とAppleの共有UGC削除要件 | 実データ外部ベータ／申請準備完了前に解決。希望を黙って全削除へ変えない |
| TECH-01 | 仮ホストでのUniversal Linksが未実証 | Phase 0はXcode署名の実機でAASAと復帰を検証（D-1-2）。TestFlightでの再確認はP1 |
| TECH-02 | 202応答後の処理をwaitUntilだけに任せると長期完了を保証できない | 最小dispatchをPoCで選定 |
| COST-01 | 利用者返金と原価免除は異なる | 実費を残し、cancel連打・API異常利用も制限 |
| COST-02 | 3,000円は園ごとの高原価処理停止線。軽量テキスト継続ゆえ総費用の絶対上限ではない | サービス全体の緊急上限は月15,000円（※提案値、最終額ではない）。Rate limitは別 |
| OPS-01 | 仮ドメインではメール送信元準備が自動で済まない | Provider／送信元検証と外部宛到達を実証 |

## 変更管理

承認済みユーザー判断を変える変更はCR-ID、理由、選択肢、影響する要件・API・データ・費用・プライバシー・テストを記録する。技術の具体化は採用ADRへ根拠を残す。未検証結果を『合格済み』としない。

GitHubへ保存する段階では文書をPR化し、実装Issueから要件IDを参照する。今回、GitHubへの書込みは行っていない。新しい多数の質問を追加せず、未入力の外部アカウント情報と技術PoCで判明した実際の制約を順に解消する。
