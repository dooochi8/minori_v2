# G1 表示園に束縛した共通選択要求

HIRANO-378。REQ-ORG-02/T-TENANT-01、REQ-APP-01/03、T-UI-01。2026-10-19 JST。

このstageの製品差分はgarden-hooks.tsだけ。開始版は6cc72531cf659cb0e8f8497ee70ebf397803bc96、main/baseは17e8a17a021d08a527d5086ec4854253194e68f7。API、利用順序、commit trueと物理保存の違いは[実装契約](../../implementation/garden-selection.md#表示園に束縛した選択要求g1)を正本とする。

## 再現と選んだ構造

候補null、正規createApp/実Session/所属[A,B]で、隔離した実useGardensの内部Aと表示Bを直接観測した。旧choose(A)の後も候補nullで、期待する本人Aと不一致。原本は/private/tmp/hirano378-choice-contract-20261019/red/results.json。これは通常consumer成功ではない。

from/toだけの一回呼出しではdialog中の意図を固定できないため、要求そのものを保持する形を採用した。作成時は保存しない。元record/本人/世代/両園Membershipをcommit前にも検査し、write前に消費する。接続hookはcommit済みの表示園とlocation4要素にleaseを束縛し、POP/ABA/unmount後の旧要求を拒否する。旧chooseは内部園をfromとする既存利用として残す。

検査途中、破棄される本人renderがrender中のscopeRef書換えで現在要求を誤って失効するredも観測した。identity-red/results.jsonでfalse≠true、identity-green/results.jsonで修正後を記録。現在options/mountの公開もlayout effectへ移し、未commitのrenderを現在Sessionとして公開しない。保存層や認証lifecycleの編集は不要だった。

## 再実行可能な検査

Node24/pnpm11、既存依存だけを使う。build-choice-probe.mjsで隔離probeをbuildし、choice.mjsへ未使用labelを渡して実行する。出力は/private/tmp/hirano378-choice-contract-20261019/<label>/results.jsonと動画。6005だけを使い、fixtureはlocalhost以外の通信を拒否する。既存fixture原本は変更せず、新出力へ向けたchoice-fixtureを分離した。

- GCH-01。内部A/表示B/候補null、要求作成のwrite0、確定後bounded本人A、所属順[B,A]reloadでA。
- GCH-02。同表示園/同園/無効boundedID、loading/failed/empty/disabled、別本人GET、旧実200/401と現在401の拒否。
- GCH-03。各location要素、制御値の復帰と実ブラウザBack/POPによる元URLへの復帰、表示ABA、record/本人/世代/Membership、unmount、並行要求/二重commit、破棄location/本人renderとlayout前後。
- GCH-04。getter/get/set/remove拒否の非throwとmemory_only/実Storageの区別。SSRはchoice-ssr.mjsで実renderする。既存adapter/lifecycleのtombstone・removeとmemory分離・SSR/不正ID試験も維持する。
- 従来7通常画面のB→reload Bはchoice-reload.mjsで、通常built SPA/実Session/同D1を録画する。probe録画とは別判定。

各原本はat-start source hash、実HTTP、同D1前後instance、Provider未設定、外向き通信、停止/dispose、動画hashと対応付ける。checkpointのraw headが未commit前6ccでも、captured source hashと新Git blobの一致で説明し、raw headを書き換えない。

## 品質と未達

最終head・全検査のexit・source/build binding・独立2レビューの実起動と回答原文・自然CI・動画decode結果は最終local handoffへ記録する。検査が終わる前にこの文書だけで合格としない。

独立レビューは同一固定source/spec/evidenceのみの入力を2別contextへ渡し、相互回答・既存レビュー・親評価・全Gitdiffを除外する。Sol6.1/highを明示し、全員完了後に主担当が統合する。OS強制readonly/内部推論深度は観測と呼ばない。security-reviewは表示/URL/Storageから現在Session/GET本人/Membership/record/世代/commitの境界を対象とする。システム全体の安全性保証ではない。

consumer routes/components/guards、共有text/router/API/schema/root依存は無変更。通常mailのURLB→A保存赤とCore5 hash5赤は、未接続のため未解消として前段原本を保持する。他4画面で同じURL保存赤を動的に測ったとは報告しない。通常3文章の生成/版/409/20版/固定Snapshot/API/DB契約は不変blobと前段の有効証拠を根拠に再利用し、G1の通常consumer接続成功へ読み替えない。

server user_preferences、別端末同期、タブ終了保持、固定Cloudflare URL、iPhone/iPad/Simulator、署名/実機、TestFlight、実Provider品質/費用/本番は未達。元4CSS失敗も未変更。動画はGit/APIupload禁止、親GUI添付と全時間再生は別gate。Linear終了コメント/状態更新は親担当で、このchatからは未投稿案を返す。merge/retarget/rebase/force/main push/deployは行わない。
