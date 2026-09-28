# 第6波: 園一覧と端末下書きのローカル結合確認

実施日: 2026-09-28 JST。対象コード: `c01d890752da9eb3cb5fbd64c22e3e137ce3558a`。
Session/下書きの実装は `b9d8a7134a337c09728b45001eb9b01873ddaf44`、園一覧の境界修正は `6322ec3` を含む。

## 環境と証跡の境界

- Node 24.11.0、ローカル workerd / D1 / R2、Codex内ブラウザ。
- Web `http://localhost:5472`、API `http://127.0.0.1:18792`。検証時のみ起動する一時環境。
- test-only email deliveryで合成アカウントA/Bを確認済みにした。実メール配送、実園データ、実Provider、実課金、remote Cloudflareへの接続はない。
- Aは2園、Bは別の1園にのみ所属。Cookieは通常の認証APIで発行し、Cookie/Tokenは出力・永続化しない。
- 下書き入力UIはまだ未実装のため、ローカル検証ページから有効な形式の合成下書きを実IndexedDBへ1件投入した。削除は製品のSession連携処理で行い、検証ページは読み取りだけで結果を確認した。
- 一時ページは製品・PRに含めない。自動保存、保持期限の業務仕様、添付再送の実装完了を意味しない。

## 実ブラウザ結果

| 操作 | 実測結果 |
| --- | --- |
| フォームからAでログイン、ホームを復元 | Aのプロフィールと所属する2園だけを表示 |
| 表示中の園をあおば→さくらに選択 | 園名とroleがowner→memberに追従。AI Appは準備中のまま |
| 設定画面からlogout | ログイン案内へ遷移。下書き1件→0件 |
| 別タブ相当の合成操作でCookie主体をA→Bに変更し、アプリを再読込 | Bのプロフィールとひかり園だけを表示。旧A下書き1件→0件 |
| Bのlocal D1のSession updated_atをidle 14日境界へ進め、ホーム再読込 | Session復元を拒否してログイン案内へ遷移。B下書き1件→0件 |
| ログイン画面から単端末logout | logout完了表示。下書き1件→0件 |
| ログイン画面でパスワード再確認後、全Session失効 | 全端末logout完了表示。下書き1件→0件 |

アカウント変更試験は、Cookie変更後のSession再取得と旧利用者の消去を実測したもの。同時タブの全競合組合せや遅延401のブラウザ障害注入を網羅したものではない。

![所属園の表示切替](../assets/HIRANO-374-garden-switch.png)

![期限切れ復元後に下書き0件](../assets/HIRANO-377-expiry-cleanup.png)

## 自動検証との分担

- `apps/api/tests/tenancy-auth-integration.test.mjs`: 公開createAppと実Session Cookieから本人の園だけを返す。別本人・query差替え・停止所属・空一覧・期限切れ・本人停止・logout後を検証。
- 上記と `tenancy-router.test.mjs`: 14/14成功。所属128件境界と超過時の拒否、未知状態、Sessionの再検査を含む。
- 園model/UI、AppShell UI、offline lifecycleの狭い結合検査: 18/18成功。
- IndexedDB世代失効、遅延書込、保存領域失敗、identity不一致・旧応答の破棄は自動テスト側で検査する。
- 型検査、lint、workspace boundaries、差分検査は成功。CIと最終レビューは各PRの最終headを根拠とする。

## 残る確認

remote D1/R2、実メール、実Provider、iPhone/iPad実機、添付・自動保存・再送、招待発行/所属承認は未実施または未接続。T-OFF-01 / T-TENANT-01の実環境受入やPhase 0全体の完了にはしない。

## 競合修正後の再確認（2026-09-28 JST）

対象コード: `b8ae415270f223cbfa18aa1565b1ad5d6a340064`。下書きCAS修正`f7c6ace`と、PR35のlocal AI永続化`6ec7470`を含む。上記スクリーンショットは最初の結合確認時点のものであり、競合修正の証明とは分ける。

同じローカル環境で次を再確認した。

- 通常フォームloginとSession復元が成功する。
- 設定logoutでログイン案内へ遷移し、下書き1件→0件。
- Sessionのidle 14日境界にした後の初回ホーム復元401で、下書き1件→0件。画面内のcurrent userが未確定でも、HTTP開始前ticketのuserを清掃できる。
- ログイン画面表示後にSessionを失効させ、パスワード入力後の全Session失効が401となった場合も、未認証画面へ戻り、下書き1件→0件。
- A→BのCookie変更後のホーム復元で、Bとひかり園だけを表示し、A下書き1件→0件。

marker CAS・ABA・旧応答の回帰は自動テストで確認した。実ブラウザで遅延レスポンスや複数tabの全競合を注入したわけではない。503時の認証維持も自動テスト範囲である。
結合後の型検査と園model/UI・AppShell・offline lifecycle/IndexedDBの狭いテスト41件が成功した。Sol / xhigh再レビューは園・下書きともP1/P2指摘なし。
local D1には0009/0010 migrationも適用したが、公開AI受付・Provider呼出・実課金は未接続のままである。
