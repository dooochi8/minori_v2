# 本番の障害に気付く（監視と通知）

本番で障害が起きたときに、利用者からの連絡より先に気付くための、知らせる条件・設定の手順・試し方を定める。気付いた後の初動と連絡は [復旧手順と障害の連絡](recovery.md#連絡)、ログの形は [死活確認と定期処理のログ](cloudflare-development.md#死活確認と定期処理のログhirano-803) にある。

状態（2026-12-30 JST）：条件と手順を決めた。**Cloudflare と UptimeRobot の設定はまだ1つも入れておらず、通知が届くことも確かめていない。** 確かめた結果は HIRANO-771 に書き、「[実施記録](#実施記録)」には作業スレッドが写す。

## 決まっていること

2026-12-30 JST の本人決定（HIRANO-771）。

- 知らせはメールで受ける。リポジトリは公開なので、アドレスは文書・PR・試験に書かず、設定の画面にだけ入れる。
- Cloudflare の通知に、無料の外部の死活監視を足す。Cloudflare の中の監視だけでは、Cloudflare ごと止まったときに気付けない。
- 本番の設定は本人が行う。

外部の死活監視は UptimeRobot の無料プランにする（[選んだ理由](#選んだ理由)）。

## 知らせる条件

| ID | 気付きたいこと | 見る仕組み | 範囲 | 知らせる値 |
|---|---|---|---|---|
| MON-1 | アプリ・D1・R2 のどれかに届かない | UptimeRobot の Keyword 監視 | 5分ごと | `/api/health` の応答に `"status":"ok"` が無い |
| MON-2 | 毎時の定期処理が失敗したか、途中で打ち切られた | Cloudflare の Monitor | 2時間 | `>= 1` |
| MON-3 | 毎時の定期処理が動いていない | Cloudflare の Monitor | 3時間 | `< 1` |
| MON-4 | 5xx か、途中で打ち切られた要求が増えた | Cloudflare の Monitor | 15分 | `>= 5` |
| MON-5 | AI の失敗が続く | Cloudflare の Monitor | 1時間 | `>= 5` |
| MON-6 | Cloudflare の側で障害が起きている | Cloudflare の Incident Alerts | — | 影響度が major か critical |
| MON-7 | 受付の直後の AI の実行が、始める前に落ちる | Cloudflare の Monitor | 1時間 | `>= 5` |

- MON-2 の範囲を2時間にするのは、毎時失敗が続く間を1つの障害として数えるため。1時間だと、失敗の行が範囲から出入りするたびに新しい知らせになる。その代わり、直してからも最長2時間は条件を満たしたままになる。
- MON-2 と MON-4 で Cloudflare の `$workers.outcome` も見るのは、CPU やメモリの上限で打ち切られた回には `scheduled_run` の行も応答の status も残らないことがあるため。
- MON-3 は、定期処理が起動しないときのため。起動しなければ失敗の行も出ないので、MON-2 では気付けない。メンテナンス中の `skipped` の行も数えるので、アプリを止めている間は鳴らない。
- MON-4 を割合でなく件数にするのは、ベータの利用者が少なく、1件の失敗で割合が大きく動くため。死活確認の失敗は、5分ごとで1回が1行なら15分に多くて4件で、それだけでは鳴らない（MON-1 が知らせる）。1回が1行かは「先に確かめること」で見る。UptimeRobot が失敗のときに余分に確かめ直すかは分からない。
- MON-5 と MON-7 は AI の受付を開けるとき（本番は HIRANO-610）に入れる。それまでは対象の行が出ない。受付の直後に落ちた実行は次の毎時の回がやり直し、そこでも落ちれば MON-2 が知らせるので、MON-7 は続くときだけ知らせる。
- 5件という値は、実際の件数を見る前に決めた仮の値。ベータの最初の2週間の件数を見て直す。

MON-2〜5 と MON-7 の SQL は下のとおり。`<ACCOUNT_TAG>` は Cloudflare の account ID、`<WORKER>` は Worker の名前（開発は `minori-v2-dev`、本番は `minori-v2`）に、`< >` ごと替える。`apps/api/tests/monitoring.test.mjs` が、この SQL をアプリが実際に出したログの行に当て、正常なときに鳴らず、わざと失敗させたときに鳴ることを確かめる。試験は SQLite に読み替えて実行し、Cloudflare が付ける `$workers.` の列は公式文書の説明から組み立てたもの。Cloudflare の上では確かめていない。ログの間引きや、毎時でない cron は、`node scripts/cloudflare-dev.mjs check`（本番は `--env production` を付ける）と deploy が拒む。

### MON-2 定期処理の失敗

```sql
SELECT COUNT(*) AS value
FROM logs.workersLogs
WHERE accountTag = '<ACCOUNT_TAG>'
  AND timestamp >= NOW() - INTERVAL '2' HOUR
  AND scriptName = '<WORKER>'
  AND (
    (attributes['event'] = 'scheduled_run' AND attributes['outcome'] = 'failed')
    OR (attributes['$workers.eventType'] = 'scheduled' AND attributes['$workers.outcome'] <> 'ok')
  )
```

### MON-3 定期処理の停止

```sql
SELECT COUNT(*) AS value
FROM logs.workersLogs
WHERE accountTag = '<ACCOUNT_TAG>'
  AND timestamp >= NOW() - INTERVAL '3' HOUR
  AND scriptName = '<WORKER>'
  AND attributes['event'] = 'scheduled_run'
```

### MON-4 5xx の増加

```sql
SELECT COUNT(*) AS value
FROM logs.workersLogs
WHERE accountTag = '<ACCOUNT_TAG>'
  AND timestamp >= NOW() - INTERVAL '15' MINUTE
  AND scriptName = '<WORKER>'
  AND attributes['$workers.eventType'] = 'fetch'
  AND (
    attributes['$workers.event.response.status'] >= 500
    OR attributes['$workers.outcome'] = 'exception'
    OR attributes['$workers.outcome'] = 'exceededCpu'
    OR attributes['$workers.outcome'] = 'exceededMemory'
  )
```

### MON-5 AI の失敗

```sql
SELECT SUM(attributes['counts.failed']) + SUM(attributes['counts.unknown']) + SUM(attributes['counts.error']) AS value
FROM logs.workersLogs
WHERE accountTag = '<ACCOUNT_TAG>'
  AND timestamp >= NOW() - INTERVAL '1' HOUR
  AND scriptName = '<WORKER>'
  AND attributes['event'] = 'ai_dispatch'
```

### MON-7 受付の直後の AI の失敗

```sql
SELECT COUNT(*) AS value
FROM logs.workersLogs
WHERE accountTag = '<ACCOUNT_TAG>'
  AND timestamp >= NOW() - INTERVAL '1' HOUR
  AND scriptName = '<WORKER>'
  AND attributes['event'] = 'ai_dispatch_failed'
```

## 設定する

開発環境に入れて下の「試す」を済ませてから、同じ手順で本番に入れる。本番の分は本人が行う。画面の名前は、2026-12-30 に公式文書で読んだもの。

### 先に確かめること

1. 対象の Worker に、`scheduled_run` を出す版（HIRANO-803 以降の main）が deploy されていて、`/api/health` の `version` が 2 であること。古ければ [deploy の手順](cloudflare-development.md#開発環境のdeploy手順)で main を出し、毎時0分の定期処理が1回動くのを待つ。
2. Cloudflare の画面で Workers & Pages → Worker → Observability を開き、`event` が `scheduled_run` の行で絞り込めること。
3. Alerts → Monitors → Create a Monitor で、dataset に Workers Logs（`logs.workersLogs`）が出ること。公式文書は「使える dataset はプランと権限による」としか書いておらず、無料プランで出るかは画面を見るまで分からない。**出なければここで止め、HIRANO-771 に書く。** 有料プランへの変更はしない。
4. 上の SQL のキーの名前が合っていること。名前が違ってもエラーにならず、0件のまま鳴らないので、プレビューの数を見て確かめる。公式文書は `$workers.` の名前を Query Builder の説明で示していて、SQL でも同じ名前かは書いていない。合っていなければ、この文書の SQL を PR で直す。
   - `event`：MON-3 の SQL で、直近3時間の `scheduled_run` の数が出る。
   - 変えないままの MON-2 と MON-4 の SQL で、異常がないときに 0 が出る。0 でなければ、キーの無い行の扱いが想定と違う。
   - `$workers.eventType` と `$workers.outcome`：MON-2 の SQL の `<> 'ok'` を `= 'ok'` に変えたプレビューで、直近2時間の成功した回の数（2前後）が出る。
   - `$workers.event.response.status`：MON-4 の SQL の `500` を `200` に変えたプレビューで、直近15分の要求の数が出る。`$URL/api/health` を3回開いて数が3だけ増えれば、1回が1行。
   - Observability で `scheduled_run` の行を1つ開き、`$workers.outcome` が付いていないこと。付いていれば、アプリが出したログの行も1件と数えられ、MON-4 が少ない失敗で鳴るので、HIRANO-771 に書いて止める。
   - MON-5 の `counts.` の3つ：AI を開ける HIRANO-610 まで確かめられない。

### Cloudflare の Monitor（MON-2〜5・MON-7）

いま入れるのは MON-2・3・4 の3つ。MON-5 と MON-7 は HIRANO-610 で入れる。

1. Alerts → Monitors → Create a Monitor で Threshold を選ぶ。
2. custom SQL を選び、時間の範囲を Manual にして、上の SQL を貼る。末尾に `;` を付けない。
3. 比較の記号と値を、表の「知らせる値」にする。
4. 名前を `<WORKER> MON-2` の形にする。
5. Execution interval は Default のまま、Repeat notification interval を `6h` にする（既定は1時間ごと）。
6. 宛先に、知らせを受けるメールアドレスを入れて保存する。

### Cloudflare の Incident Alerts（MON-6）

1. Alerts の Platform Notifications から Incident Alerts を選ぶ。
2. 影響度は major と critical、対象は Workers・D1・R2 に絞る。
3. 同じメールアドレスを入れて保存する。account に1つでよく、開発と本番で分けない。

### UptimeRobot（MON-1）

1. 知らせを受けるメールアドレスで無料のアカウントを作り、2段階認証を有効にする。支払情報は入れない。
2. 監視を足す。種類は Keyword、URL は固定 URL の `/api/health`、語は `"status":"ok"`、条件は「語が無いときに知らせる」、間隔は5分。
3. 知らせ先のメールを有効にして保存し、状態が Up になるのを見る。

種類を HTTP でなく Keyword にするのは、`/api/health` への経路が崩れて Web の画面の HTML が 200 で返ったときにも気付くため。

## 試す（開発環境）

本人の Mac で行う。どれも元に戻せる。

- 先に、作業ツリーの `apps/api/wrangler.dev.jsonc` の `account_id` を実値に置き換える（リポジトリの値は仮のもので、そのままでは失敗する）。全部終わったら `git checkout -- :/apps/api/wrangler.dev.jsonc` で戻し、`git status --short` にこのファイルが出ないことを見る。公開リポジトリなので、実値を commit しない。
- リポジトリの一番上でターミナルを開き、最初に1回、次を貼る。表の `W` と `$URL` はここで決めたもの。別のターミナルを開いたら、もう一度貼る。

  ```sh
  cd apps/api
  W() { WRANGLER_SEND_METRICS=false ./node_modules/.bin/wrangler "$@" --config wrangler.dev.jsonc --env development; }
  URL=<開発環境の固定 URL>
  ```

- **1行ずつ試し、元に戻してから次へ進む。** とくに MON-4 で止めている間に毎時0分が来ると、定期処理は何もせず `skipped` になり、MON-2 の失敗が起きない。MON-4 は毎時15分から50分の間に終える。
- 各行で、起こした時刻と、メールが届いた時刻を控える。Monitor が何分ごとに見るかは dataset で違い、10分より短くできないものもある。30分待っても届かなければ「届かない」と記録する。

| 対象 | わざと起こすこと | 届くはずの知らせ | 元に戻す |
|---|---|---|---|
| MON-1 | UptimeRobot の監視の URL を `/api/health-trial`（存在しない）に変える | 5分ほどで Down のメール | URL を `/api/health` に戻す。Up のメールも届く |
| MON-2 | `printf x \| W secret put AI_KEY_ENCRYPTION_KEY_V9999` で形の違う鍵を入れ、次の毎時0分を待つ | 0分から30分以内に MON-2 | `W secret delete AI_KEY_ENCRYPTION_KEY_V9999`（確認には y）。`W secret list` に残っていないことを見る |
| MON-3 | Monitor の SQL の `scheduled_run` を `scheduled_run_trial` に変える（1件も一致しない） | 30分以内に MON-3 | SQL を元に戻す |
| MON-4 | `printf on \| W secret put MAINTENANCE_MODE` で止め、`for i in 1 2 3 4 5 6; do curl -s -o /dev/null -w '%{http_code}\n' "$URL/api/v1/features"; done` で 503 が6回出るのを見る | 30分以内に MON-4 | `W secret delete MAINTENANCE_MODE`。同じ curl が 503 でなくなることを見る |
| MON-6 | 作った通知のメニューの Test | 見本のメール | なし |

- MON-2 の鍵が入っている間、開発環境では園の API キーの登録と、園のキーでの AI の実行ができない。AI の受付を開けていれば、まだ送っていない実行は失敗になる。登録済みのキーは変わらない。
- MON-3 で、公式文書は「行が返らない SQL は知らせを出せない」と書いている。`COUNT(*)` は一致が0件でも 0 の1行を返すはずだが、確かめていない。届かなければ MON-3 は使えないので、HIRANO-771 に書く。
- 1つの MON を続けて試し直すときは、前の失敗が範囲から出るまで待つ（MON-2 は2時間、MON-4 は15分）。条件を満たしたままだと、新しい知らせが来ないことがある。
- MON-5 と MON-7 は、AI の受付を開ける HIRANO-610 で試す。
- MON-2 を試したときに、Worker の Settings → Trigger Events → View events で、その回が失敗と出るか、同じ時刻の回がやり直されるかも控える。
- 試し終えたら、開発環境の MON-1〜4 は無効にする。開発環境は落ちていても困らず、鳴り続けると本番の知らせを見落とす。

## 鳴ったとき

最初に [復旧手順と障害の連絡](recovery.md#連絡)の「重大障害」にあたるかを決め、あたるなら受けた時刻を控えて24時間以内の初動に入る。

| ID | 最初に見るもの | よくある原因 |
|---|---|---|
| MON-1 | `$URL/api/health` を開き、`checks` の `database`・`files` のどちらが `unreachable` か。応答そのものが無ければ MON-6 と [Cloudflare の状態](https://www.cloudflarestatus.com/) | D1・R2 の障害、壊れた deploy（[ロールバック](release.md#ロールバック)） |
| MON-2 | Observability で `event` が `scheduled_run` の行の `failed_tasks`。理由は、同じ時刻の、処理の名前が `event` の行の `error`。`scheduled_run` の行が無ければ、`$workers.outcome` が `ok` でない回 | 当てていない migration、園の API キーの鍵の誤り、壊れた利用枠の予約の記録（`WAITING_RUNS_UNCLOSABLE`）、CPU・メモリの上限 |
| MON-3 | Worker の Trigger Events に直近の回があるか | cron が外れた deploy、毎回の打ち切り、1日のログの上限 |
| MON-4 | Observability で `$workers.event.response.status` が 500 以上の行と、`$workers.outcome` が `ok` でない行を、path ごとに数える | 壊れた deploy、D1 の障害、CPU・メモリの上限、メンテナンス中 |
| MON-5 | `ai_dispatch` の行の `counts` と、`ai_keys.` で始まる行 | AI 事業者の障害、鍵の誤り |
| MON-7 | `ai_dispatch_failed` の行の `error` | D1 の障害、AI の設定の誤り |

1日のログの上限（無料は 0.5GB）は、開発と本番を合わせた account 全体の値。使い切ると UTC 0時（日本時間の朝9時）まで行が残らず、MON-2・4・5・7 は鳴らなくなり、MON-3 は動いていても鳴る。

復旧のためにアプリを止めるとき（`MAINTENANCE_MODE`）は、利用者の要求が 503 になり MON-4 が鳴ることがある。止める前に Alerts の MON-4 を、復旧の見込みより長く Mute にする。解除は、アプリを戻して15分たってからにする（すぐ解除すると、止めていた間の 503 をまだ数えている）。`/api/health` は止めている間も答えるので、MON-1 は止めない。

## 選んだ理由

- **Cloudflare の Monitors**：メールはどのプランでも使え、ログの中身を条件にできる。Workers Issues も失敗を見つけるが、送り先に普通のメールが無い（2026-12-30 時点は coding agent・webhook・チャット・障害管理の道具）。Cloudflare の Health Checks の通知は Pro 以上なので使わない。
- **UptimeRobot**：公式の案内の検索結果では、無料でも商用に使え、5分ごと・50件まで。原文のページはこの環境から開けなかったので、登録のときに[規約](https://uptimerobot.com/terms/)で商用に使えることを見る。Better Stack は無料枠を個人用と書いている。Healthchecks.io は「動いた知らせが来ない」を見る道具で、Worker から外へ送る処理を足す必要がある。
- **費用**：どちらも0円の範囲。5分ごとの死活確認は1日288回で、Workers の無料枠（1日10万回）の0.3%。R2 の読み取りは月に約8,900回で、無料枠（月1,000万回）の0.1%。

外へ渡るのは、UptimeRobot には固定 URL と知らせ先のメールだけ。

## 実施記録

まだない。開発環境の試しと本番の設定のあとに、作業スレッドが HIRANO-771 の記録から、日時（JST）・対象の ID・起こした時刻・届いた時刻を写す。アドレス・account ID・固定 URL は書かない。

## 参考資料

- Cloudflare：[Monitors](https://developers.cloudflare.com/notifications/monitors/)、[Platform Notifications](https://developers.cloudflare.com/notifications/notification-available/)、[Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/#alert-on-application-events)、[SQL API の dataset](https://developers.cloudflare.com/analytics/sql-api/datasets/)、[Observability の料金](https://developers.cloudflare.com/observability/pricing/)、[Issues の送り先](https://developers.cloudflare.com/workers/observability/issues/automations/)
- UptimeRobot：[無料プランを使える人](https://help.uptimerobot.com/en/articles/11604710-who-should-use-uptimerobot-s-free-plan)、[無料プランの内容](https://uptimerobot.com/free-uptime-monitoring/)
