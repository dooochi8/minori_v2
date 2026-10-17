# HIRANO-473 メール返信の接続・検証計画

2026-10-17 JST。担当の専用worktreeは `/Users/norihitohirano/.codex/worktrees/hirano-473-mail-flow/minori_v2`、branchは `codex/HIRANO-473-mail-flow`。入力baseは `f1cd4a7e20744ae11987ff207c2eeee55da2e3b9`。origin/mainも同じSHAと再取得確認した。共有checkoutのlocal mainは `30e886e719f2253e6b7b55176031fda7f1c91fac` のままで、書き換えていない。

## 今回の範囲

入力、確認、ローカルMock Run、構造化出力、編集、明示保存、reload復元、件名と本文のコピー、共有snapshotを接続する。実Provider評価、費用発生、本番公開、送信、iOS実機合格は含まない。production manifestの `runnable:false` と通常受付の拒否は維持する。

共通のAPI、client、dispatch、router、DB、contract index、shared-form、lockfileはHIRANO-472が所有する。473は検証済みcheckpointを親から受領してから通常mergeで取り込み、メール固有のconsumerを実装する。存在しないDraft HTTPを推測した実装や独自の永続storeを作らない。

## 工程

- [x] Issueを再取得し、Team hirano / Project minori_v2を確認する。
- [x] 専用managed worktreeと担当branchを確保し、IssueをIn Progressにする。
- [x] howで現行のメール入力・元出力・編集境界を追う。
- [ ] architectのGround、Sketch、Implementを実施する。Sketchは472契約受領後に、メールconsumerの構造だけを比較する。共通契約を代替設計しない。
- [ ] メール固有差分を実装する。担当チャット自身が単一の実装ownerとして書き、独立レビューで担当を分ける。
- [ ] 受入条件を実HTTP、local D1、実ブラウザで検証する。
- [ ] 同じ固定headと受入条件に対する独立した2レビューを完了する。
- [ ] pnpm verify、最終head CIを確認し、PR作成・添付、Linear記録・In Review・読戻しを行う。

現時点のthroughput checkpointは次のとおり。

- Blocking first steps: 472の上流PR、base/head、契約文書、Mock注入方法の固定が画面接続の前提。Stage Aの要件整理と既存契約の回帰検査は進める。
- Independent workstreams: 読み取り調査はexplorer、実装・ローカル検査はこの担当、独立レビューは同じ入力の別contextへ分ける。
- Shared mutable state: 472の共有ファイルと調整storeへ書かない。473の書込、install、検査は専用worktreeだけで順番に行う。ブラウザ使用は親の調整後にする。
- Smallest safe decomposition: メール固有consumerは一担当にまとめ、原AI出力と編集値の保持・認可変更時の破棄を一貫して検証する。共有基盤は別ownerに固定済み。

## 既存実装と保持条件

`packages/contracts/src/mail-reply.ts` は `MailReplyInput` と `MailReplyDraft { subject, body }`、厳密な入出力parser、Prompt、全4言語と全6トーンを覆う7 Fixtureを持つ。既存Fixtureの追加は不要。`executeMailReply` は同parserとPromptを利用し、completed、empty、refused、failed、acceptance_unknownを区別する。

`MailComposeForm` の材料と件名・本文は別stateで、件名と本文の編集は入力確認フェーズを戻さない。元出力は本人・選択園の認可済みRunを取得し、mail / succeeded / settled / textの場合だけ明示操作で本文へ入れる。本文に編集値があれば上書きできず、件名と本文を推測分割しない。この旧plain text取り込みを、構造化された新mail結果の取得と混同しない。

identity、園、sourceRunId、sourceOrganizationIdでeditorをkey付けし、切替で旧editorとコピー試行を無効化する。現在は材料・編集値があれば離脱確認を出す。入力に戻る操作や再生成で利用者の編集を黙って消さないことを接続後も守る。

データの形は原AI出力 `MailReplyDraft` と現在の編集 `MailReplyDraft` を分ける。共通clientが返すRun/Draft/revision/Version/Snapshotの型をそのまま利用し、booleanの組合せで受付不明や成功を表さない。具体的な型・import・操作名は472契約受領時に確定する。

## 要件と検証対応

正本はv0.7の01、03、04、core6、09、11。04に記載されたDraft、Version、Share APIは設計契約であり、このbaseで実装済みとは扱わない。

| 要件 | Test ID | 今回確認する振る舞い |
| --- | --- | --- |
| REQ-APP-01 | T-APP-01 | mailの入力・履歴・結果が他機能と混在しない |
| REQ-APP-02 | T-APP-02 | productionは準備中、ローカルserver-owned Mockだけを有効化 |
| REQ-APP-03 | T-UI-01 | 狭幅と通常幅で入力、結果、編集、コピー、保存、共有を操作 |
| REQ-APP-04 | T-SAFE-01 | 下書き表示を保ち、送信経路を追加しない |
| REQ-CONTENT-02 | T-DRAFT-01 | 原AI出力不変、明示保存だけ新しい版、直近20版、revision競合409、復元は版を消費しない |
| REQ-CONTENT-03 | T-SHARE-01 | 今の下書きからsnapshotを固定、非公開材料を含めず、共有は版を消費しない |
| mail固有 | T-FEAT-01 | subject/body、全言語・トーン、日程・約束の創作禁止、別編集・コピー |
| REQ-ORG-02 / REQ-CONTENT-01 | T-TENANT-01 / T-HISTORY-01 | 本人・園の認可、複数所属の非先頭園でもreload復元、越境取得0 |
| REQ-API-01 / REQ-COST-03 | T-IDEM-01 / T-COST-02 | 同一操作の二重Run・Provider呼出・クレジット消費を防ぐ |

03はsucceededでsettledまたはreconciliation_pendingの結果を認可済みGETで返す。旧画面のsettled限定をそのまま新経路へ複製しない。精算待ちを送信済み、提出済み、精算完了とは表示しない。

共有元は未保存の現在下書きも含み、draft_revisionが競合すれば409。共有、版復元、自動保存で保存版を増やさない。版とsnapshotから元入力やPromptを表示しない。

## 境界と失敗条件

HTTP受付と結果GETを通し、empty、refused、failed、acceptance_unknown、実行中を通常の完成と区別する。Session 401、別本人、別園、非所属、入力不正、draft revision 409、旧scopeの遅延200を検証する。scope変更時は旧本文と旧操作を表示しない。

元のAI出力、編集下書き、保存版、共有snapshotの本文をそれぞれ再取得して照合する。保存・共有の再試行で成功メッセージを捏造しない。具体的なHTTP status/codeの扱いは472の固定契約へ照合する。

## 連続録画と証拠

親がブラウザ利用を調整した後、実アプリをローカルで起動し、非先頭園で入力→確認→Mock生成→編集→明示保存→reload→同園・Run・編集値の復元→件名と本文のコピー→共有snapshotを連続操作する。静止画の結合を録画と呼ばない。

動画はGitへ追加しない。対象SHA、ローカル起動設定、Run ID、Draft ID、revision、Version、Snapshot ID、AI原文と編集保存値、版数、provider呼出数、creditとHTTP POST数を証拠メモへ記録する。動画の絶対pathと再生先をPRへ付ける。実API未使用のMock/local D1検証であることを明記する。

## モデルと工程適用

このチャットのランタイム記録 `/Users/norihitohirano/.codex/sessions/2026/10/17/rollout-2026-10-17T19-02-55-01a14950-81d1-7401-b3a6-0ad70f6af2d0.jsonl` のturn_contextはmodel `gpt-6.1-sol`、要求effort `xhigh`。内部で適用された推論深度は観測していない。読み取り担当はOS強制read-onlyを保証しない。

poteto-mode、how、verify、security-review、search-first、model-the-domain、technical-writing、unslopを適用する。architectのSketchと実装照合は472契約受領後に実施する。共通依存は既存472成果を利用し、追加依存は導入しない。UIの設計・実装確認はplan-design-reviewとemil-design-engを対象の導線だけに適用する。rebase、force、PRのマージ、deploy、本番runnable化は明示の禁止に従い行わない。親が具体的に許可した472依存版だけを担当branchへ通常mergeできる。実Provider品質・本番・iOSは今回のローカル合格から推定しない。

## 未受領の依存

472の検証済みPR、branch、base/head SHA、契約文書、fixture起動方法、run結果とdraftの構造化形式、scope復元方法、失敗コード、ローカルserver-owned注入方法は親から未受領。Stage Bの接続は未着手。


読み取り調査は `mail_source_grounding` が担当した。ランタイム記録 `/Users/norihitohirano/.codex/sessions/2026/10/17/rollout-2026-10-17T19-04-37-01a14952-0fbb-7161-833b-c161454e4a81.jsonl` のturn_contextは `gpt-6.1-sol/xhigh`。同担当のno-comments監査では、Stage Aの試験追加にコメント・抑制追加なし、削除候補0件、MUST KILLなしだった。独立した最終2レビューの代わりにはしない。

`executeMailReply` は現在attemptNumberを1に固定し、AbortSignalとproviderRequestIdの受渡しを公開していない。既存ProviderAdapterと画像実行関数にはそれらの契約がある。472のworker接続で必要な場合は、このメール固有ファイルで受渡しを追加する。472の未受領契約を想定した署名変更はまだ行わない。
