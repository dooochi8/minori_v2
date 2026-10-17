# HIRANO-476 イラスト画面の接続計画

2026-10-17 JST。基準は PR117 `a70a820d73908ac367cc09b3500ab555f34d4c0c`。main は `30e886e719f2253e6b7b55176031fda7f1c91fac` であり、PR117/114 は未マージ依存として扱う。

## 範囲と工程

- [x] Ground: 担当Issue、入力・確認・園/ユーザー切替・安全仕様を調査。
- [ ] Sketch/Agree: 2案を比較し、475の共通契約を受けて消費形を確定。
- [ ] Implement: 専用UIと固有テストのみを変更。
- [ ] Verify: pnpm verify、ローカルHTTP/永続D1/R2、ブラウザ、動画、独立レビュー2本、最終SHA CI。
- [ ] PR: 475新branchをbaseとしてpush/PR作成。Linearへ結果記録後に読戻す。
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

入力エラーと確認snapshotを変更した版で、typecheckとbuild、固有7検査に合格。lintはsnapshot追加前の版で合格し、最終統合版でpnpm verifyを実行する。

既存wave9の使い捨てfixtureを127.0.0.1:5479で起動し、合成ownerでIABから実操作した。空の内容→内容欄、画風空欄→画風欄へフォーカス。入力後の確認→privacy見出し、Tab→確認ボタン、Return→未公開見出しへ移動。入力へ戻ると両値を保持し内容欄へフォーカス。園切替のEscapeで入力を保持し、再度切替して破棄を確定すると別園で両欄が空になった。

これは入力画面の検証であり、画像生成/永続D1/R2/再生成/ダウンロードの統合証拠ではない。wave9 fixtureはメモリ内であり永続保存の受入に流用しない。小画面・VoiceOver・iOS実機は未確認。スクリーンショットはローカル作業成果 `/tmp/hirano476-privacy-preparation.png` に保持した。
