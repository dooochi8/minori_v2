# ローカル互換実験の固定入力

基点は `17e8a17a021d08a527d5086ec4854253194e68f7`。製品のBetter Authは1.7.5で、D1＋Drizzle、core＋Organization、Cookie Sessionを使う。OAuth Providerのruntimeは存在しない。本実験は製品のcreateAuthRuntimeを呼ばず、standalone auth configと使い捨てSQLiteへ公式OAuth Providerを接続する。

実験用の形は `auth config`、`HTTP runner`、`redacted observations` の3つ。Node24のSQLiteを公式migrationで初期化し、loopback 5997を認証サーバー、5998をcallback先に使う。ユーザー、password、Cookie、code、PKCE verifier、Token、署名秘密鍵は毎回生成し公開成果物へ書かない。

## 工程

- [x] 現行Issue、固定main、専有パス、PR124の非重複、公式依存の版／peer／MIT licenseを確認する。
- [x] 公式libraryのstartup、migration、実HTTP signup/login、public client登録を観測する。
- [x] Authorization Code＋S256 PKCE正常交換を観測しcheckpointを親へ返す。
- [x] 欠落／誤verifier／plain／code再使用／redirect不一致／audience／scope／expiry／refresh／revokeを実HTTPとDB相関で検証する。
- [x] HTTP本文を安全なshapeと相関hashへ投影し、stop/disposeとport解放を確認する。
- [x] 文書、依存lock、sourceと証拠manifest、専用試験とpnpm verifyを揃える。
- [x] 同入力のSol6.1/high独立explorerレビュー2本を別contextで実行し、全文とactual turn_contextを保存する。
- [ ] PR作成／添付、exact-head CIの読戻し、Linear成果記録と再取得を行う。

上記は証拠commit時点の状態。公開後の最終headを自己参照するcommitは作らず、外部PR／CI／Linear読戻しと最終commit・manifestの照合は、Git対象外の`.runtime/delivery/`へ保存して親へ納品する。

## 工程置換

Skill toolがないため日本語入口SKILL.mdの読取を実行対応とする。howの製品auth経路追跡とarchitectの形比較は主担当で行う。追加実装子は禁止、review2本だけ許可されているためdesign arena／別explainer／comment専用子は起動しない。HTTP直呼び＋SQLiteと実libraryを最小構成とし、browser自動化はlogin/consentがHTTPから実行できない場合だけ追加する。TDD対象の製品bugではないので先にmock testを作らず実protocolの観測と拒否試験を作る。2reviewの一方に設計／境界／注釈／証拠を独立に検査させ品質を維持する。

## 残るGate

製品Session／membership／role／重要操作再認証／即時失効／絶対30日と未使用14日への接続、Keychain／Capacitor／WKWebView／実機／固定公開host／実TSTREAMは未実施。製品の認証方式採用、ADR変更、production runnable化は権限外。本ローカル実験の成功ではIssue全体をDoneにしない。
