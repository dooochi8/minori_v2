# HIRANO-476 イラスト画面の接続計画

最新版は末尾の「main統合後の最終確認」。以下の基準点は準備時点の履歴として保持する。

2026-10-17 JST。基準は PR117 `a70a820d73908ac367cc09b3500ab555f34d4c0c`。main は `30e886e719f2253e6b7b55176031fda7f1c91fac` であり、PR117/114 は未マージ依存として扱う。

## 範囲と工程

- [x] Ground: 担当Issue、入力・確認・園/ユーザー切替・安全仕様を調査。
- [x] Sketch/Agree: 2案を比較し、475の共通契約を受けて消費形を確定。
- [x] Implement: 専用UIと固有テストのみを変更。
- Verify: pnpm verify、ローカルHTTP/永続D1/R2、ブラウザ、動画、独立レビュー2本、最終SHA CI。結果は統合検証記録とPR/Linearへ記録する。
- [x] PR: 475新branchをbaseとしてpush/PR作成。Linearへ結果記録後に読戻す。
- Scrap: 同じ契約に対する構造的な問題が繰り返した場合に再設計。現段階では対象外。

## 分担と依存

- Blocking first steps: Linear Team hirano / Project minori_v2 を確認しIn Progressへ更新。専用worktree/branchを作成済み。
- Independent workstreams: 読取設計2本。実装はイラスト固有UIの単一owner。475は共通API/保存/client/hooksとNurieを所有する。
- Shared mutable state: 共通clientのRun状態、再送/取消/認可/画像URLを複製しない。475の固定SHAを通常merge後に消費する。
- Smallest safe decomposition: 同じ画面内の状態と入力が結合するため、書込ownerを1名に限定。独立レビューは別コンテキスト2本。

## 現状と必要な契約

既存は入力→privacy→unpublishedのみ。生成ボタンは無効。fixture画像を表示する経路もまだない。user/garden keyの再mountと入力破棄確認を維持する。

475から必要なものは、1) 共通client/hookのimport pathと型、2) scope/user/garden、start/resume/retry/cancel/downloadの責任、3) empty/refused/failed/unknownの判別、4) 保存画像Artifactと認可URL、5) 未公開ゲートとローカル注入の起動方法、6) 新base branchと固定SHA、7) HTTP/永続D1/R2の検証証拠。

未確定endpoint・response・共有型は追加しない。画像を含む共有は472の接続が未実施なら未達とする。実Provider評価、実費、公開、deployは今回の許可外。Manifestのrunnable:falseを維持する。

## 原則とモデル

Model the Domain原則に沿い、入力エラーを対象fieldとmessageの組にした。Run状態の正本は共通clientとし、画面側は入力確認と表示に限定する。

親のturn_contextでmodel=gpt-6.1-sol、effort=xhighを確認済み。内部の実推論深度を観測したという意味ではない。設計子は同じmodel/effortを明示。OSによる読み取り強制は保証しない。


## 設計比較と採用

設計Aは入力確認のみを固有stateへ保持し、共通Run stateを直接描画する。設計Bは共通stateから画面用の判別unionを純粋関数で導出する。Run状態を複写しない点は共通。

Aを暫定採用する。現段階で画面全体の新unionを追加するより、既存入力を残し共通契約へ直接接続する方が型の重複を減らせる。475の確定契約と実装時に照合する。privacyで正規化済み入力snapshotを保持し、編集は確認を取り消す。受付や生成はeffectで起動せず、明示操作で共通clientを呼ぶ。

設計担当2本のturn_contextでgpt-6.1-sol/xhighを確認。同一モデルでありモデル多様性はない。設計Aの「終了時clean」は実際の親の変更と一致しないため採用せず、両案の根拠をa70a820の読取版に限定する。

2026-10-17 JSTの暫定共通案は、既存受付と202を維持し、画像結果のfile_id/PNG形式/寸法/容量を既存認証付きcontent取得へつなぐ方式。再生成はparent_run_idと新冪等キーで別Run。固定SHA・公開型・fixture未到着のため、暫定案から通信実装を作らない。

安全仕様はPrompt規則に保持されるが、現HEADで児童本人の機械的拒否や実Providerの名称一般化が保証された証拠はない。画面は独自の正規表現置換や拒否後の言換えを追加しない。475の共通経路との統合と実Provider評価の未確認を区別する。


## 統合前の入力画面検証

入力改善の固定版 `35b0afed4397d3b878f1f6ca9e19e7efcc5bc6b6` で `pnpm verify` が終了コード0。lint、境界検査、型検査、基本433件・API328件・DB15件（計776件）、Web/Worker buildを通過した。ログは `/tmp/hirano476-verify-preparation.log`。画像統合後は対象版が変わるため、最終版で改めて検証する。

既存wave9の使い捨てfixtureを127.0.0.1:5479で起動し、合成ownerでIABから実操作した。空の内容→内容欄、画風空欄→画風欄へフォーカス。入力後の確認→privacy見出し、Tab→確認ボタン、Return→未公開見出しへ移動。入力へ戻ると両値を保持し内容欄へフォーカス。園切替のEscapeで入力を保持し、再度切替して破棄を確定すると別園で両欄が空になった。

これは入力画面の検証であり、画像生成/永続D1/R2/再生成/ダウンロードの統合証拠ではない。wave9 fixtureはメモリ内であり永続保存の受入に流用しない。320×740pxのviewportで、clientWidth/scrollWidthはいずれも305px（縦scrollbar15px）だった。横はみ出しがなく確認ボタンを操作できた。VoiceOver・iOS実機は未確認。スクリーンショットは `/tmp/hirano476-privacy-preparation.png` と `/tmp/hirano476-mobile-preparation.png` に保持した。


## 入力改善の独立レビュー

同じ `a70a820…35b0afe` を別コンテキストの読取担当2本がレビューし、両方とも実害のある指摘なし。対象はエラー欄、確認snapshot、編集時の確認取消、フォーカス、主体切替での入力破棄。画像実行・永続保存・最終CIは判定外であり、統合後の最終レビューへ流用しない。

設計・レビュー担当はいずれも実起動記録のmodel=gpt-6.1-sol、effort=xhighと一致。同一モデルの独立レビューであり、モデル多様性やOSによる読取強制は保証しない。変更コードにコメント・抑制追加はない。

## 統合後の受入と操作動画

475の固定SHA、公開client、永続fixtureを受けてから次を実施する。現段階では未実施。

1. 通常buildは未公開を維持し、fixture外の受付が拒否されることを確認する。
2. 合成本人・園で、入力→個人情報確認→明示実行→保存済みPNG1枚表示まで進める。連打でRun/予約が増えないことを照合する。
3. 認証付きdownloadのPNG signature・寸法・hashを保存物と照合する。取得だけでRun/予約/クレジットが増えないことを確認する。
4. 再読込で同じRun/画像を復元し、新Run/Provider呼出を作らない。URLに本文やTokenを載せない。
5. 再生成は別Runとして実行し、元Run/画像を保持する。成功時1画像クレジットをD1記録と照合する。
6. 園・本人の切替とSession失効で旧画像/downloadが消え、遅延応答でも復活しないことを確認する。別主体の直接取得も拒否される。
7. empty/refused/failed/受付不明/読取失敗/取消を完成画像と区別し、再取得と課金される再実行の操作を区別する。
8. 小画面、キーボード、フォーカス、処理中・失敗の通知を実画面で検証し、未確認の実機条件を記録する。

利用者の追加希望により、入力→確認→生成→保存済み画像表示→再読込→ダウンロードは実操作を連続録画する。静止画をつないだ動画では代替しない。冒頭または添付説明に「ローカル検証・モック画像、実API未使用」と明記する。自動保存の仕様なら動画用の保存ボタンは追加しない。

動画はGitへコミットせずPR本文またはコメントへ添付し、Linearにも参照を残す。原本/成果物の絶対path、再生可能な添付先、対象SHA、Run/保存物/download照合の証拠を記録する。画像共有・実Provider品質・本番公開は別の残条件として保持する。

現環境のIAB browser/tab capability一覧には連続録画がない。QuickTimeの「新規画面収録」メニューは確認できたが、選択後に操作可能な録画パネルを取得できておらず、録画方法は未確定。録画を成功扱いせず、統合後に手段を確立できなければ具体的な未達として報告する。

## 現在の状況

上記は入力準備時点の計画・部分証拠。共通PR118の64af904を通常mergeし、イラスト固有UIを接続した。最新版の実画面・保存照合・38.84秒の連続録画と残条件は [画像接続の検証](./hirano476-image-integration.md) を正本とする。通常Manifestの未公開は維持し、IssueをDoneにしない。


## P2追加対応

非先頭園のreload失敗を先に再現し、共通51ce4b9の契約へ固有routeをfc470dcで追従した。同じ回帰はgreen、影響する園/本人scopeと独立2レビューは通過。新主動画は非先頭園の27.64秒。Session境界も再確認済み。全体検査・最終CIの結果はPR/Linearへ記録する。初期の基準点・旧版の証拠は履歴として保持し、新版の検証へ読み替えない。


## main統合後の最終確認

2026-10-17 18:28 JST。main `74c4c6f1632b498ec2dec4095ac3added6de218f` を通常mergeし、製品固定版048edf1で新版の受入を取り直した。基本495/API360/DB15の計870件、lint・境界・型・Web/Worker buildが成功。固定main…headを独立2本がレビューしP1/P2なし。

非先頭園で入力→確認→生成→D1/R2保存→reload→PNG downloadが成功。連続主動画は13.2秒・330framesで、原本WebMとMP4を実再生した。別Run再生成と各1画像クレジット、園/本人scope、実200遅延、非成功5種、通信失敗、実202応答喪失、実D1 Session失効と401後のlogin導線も同版で確認した。正本は[統合検証記録](./hirano476-image-integration.md)の末尾。旧動画・旧検査・補助のred attemptは新版成功へ含めない。

今回の工程は既存Illust接続の通常統合と検証で、新設計・新依存・新外部連携はないためarchitect/arena/search-firstの新規実行は対象外。読み取り調査をバッチ化し、書込ownerを固有UI/文書の1名に固定。独立2レビュー、専用出力の境界補助、主要UIと保存の実照合で品質保証を維持した。全境界は同一5479で順番に実施し、共有API/client/fixtureの独自修正はない。

以後は検証文書2件だけのcommit、製品tree同一の照合、通常push、最終head CI、PR/Linear記録と読戻しを行う。auto merge、retarget、force、main pushは担当範囲に含めない。実Provider・費用・公開・runnable化・実機は未達として、IssueはIn Reviewを維持しDoneにはしない。
