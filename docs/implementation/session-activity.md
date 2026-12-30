# Web Session activity 接続

HIRANO-388 / REQ-AUTH-01・REQ-AUTH-04 / T-AUTH-01・T-AUTH-03

## 目的

ログイン済み利用者の「未使用14日」を、Session復元や自動確認ではなく、実際の利用者操作で延長する。

## 呼び出し条件

- ホーム・設定間の明示的な画面遷移（ナビゲーション、ブランドリンクを含む）
- 設定テーマの変更

上記のクリックまたは変更イベントから、`POST /api/auth/session/activity` を呼び出す。
`get-session`、初期表示、再読込、自動poll、ログイン直後のSession確認では呼び出さない。

## 間隔制御と失敗時の扱い

- 同一ブラウザSessionでは5分以内の連続操作を1回にまとめる。
- 同時に複数操作が発生した場合は、進行中の1リクエストを共有する。
- 応答が5秒以上続く場合は中断して通信失敗として扱い、次の明示操作で再試行できる。
- 通信失敗や非401のエラーは操作を妨げず、次の明示操作で再試行できる。
- 401は現在のSessionが失効した状態として、既存の`signed_out`表示へ遷移する。

間隔情報はメモリ内だけで保持し、Cookie・Session token・利用者情報をブラウザ永続領域へ保存しない。
ルート遷移でコンポーネントが再マウントされても、同一Sessionの間隔制御を共有する。

## 競合保護

ログアウト・Session復元の世代が変わった後に到着したactivity応答は、現在のSession状態を上書きしない。
異なるSessionの応答で新しいSessionをログアウトさせないよう、呼び出し世代をガードする。

サーバーの認可の照合は、記録で進む`session.updated_at`の一致を求めない（HIRANO-921）。記録と重なった読み取りや書き込みは通し、ログアウト・期限切れ・メール確認の取り消し・停止・退園・降格は、記録の有無にかかわらず断る。一致を求める書き方は`tests/session-activity-equality.test.mjs`が止め、重なりは`apps/api/tests/session-activity-race.test.mjs`が照合の直前に記録を差し込んで確かめる。

## 対象外

- API、DB Schema、Migrationの変更
- 実メール、実機、remote Cloudflare、本番デプロイ
- AI Appの未接続操作

## ローカル実測記録

### 2026-09-28 JST / 原head `8ceb5af`

- `http://localhost:5174` のWeb、test-only Worker `18787`、local D1で確認。
- 合成ユーザーでログインし、home表示後にsettingsへ遷移すると、`updated_at` は
  `1790557718724` から `1790557767569` へ更新された。
- themeの連続変更は間隔内で抑制され、reloadでは`updated_at`が変化しなかった。
- fixtureのSession時刻を14日超へ変更した後のtheme操作で、期限切れ表示へ遷移した。
- 再ログイン後のsettingsからのlogoutとreloadで、未ログイン保護画面を確認した。

### 修正headでの追加確認

- 同一emailのrestore世代を跨ぐ旧401を新しい購読者へ適用しない回帰テストを追加。
- レスポンス本文stallの5秒timeout・body cancel・次回再試行の回帰テストを追加。
- 修正headでのブラウザ再実測は未実施。実メール、実機、remote環境は未実施。
