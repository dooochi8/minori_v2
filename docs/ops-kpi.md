# 週次利用園数と成果物の再利用率（KPI）

主要 KPI を、単なるアクセス数と分けて本文なしで数える（REQ-MEASURE-01、REQ-OPS-02、T-KPI-01、HIRANO-630）。集計を見る画面はまだない。運営者が `scripts/ops-kpi.mjs` で取る。

## 記録するもの

D1 の `artifact_usage_events` に、成果物ごと・種類ごとに最初の1件だけを残す。列は園 ID、成果物 ID（AI 結果の `result_reference`）、種類、App の ID、時刻（UTC の epoch ミリ秒）だけで、本文・ファイル名・利用者 ID・Token は持たない。

| 種類 | 記録する時点 |
|---|---|
| `generated` | AI Run が `succeeded` になったとき（確定時と、照合で `succeeded` に移ったとき）。失敗・取消は残さない |
| `copy` | 画面で文章の下書きの本文や項目をクリップボードへ書けたとき（書けなかったときは送らない）。画面が `POST /api/v1/usage-events`（`event: copy`、`artifact_id`、`X-Minori-Organization-Id`）を送り、応答は 204。記録の失敗は画面の操作を止めない。本人の文章の成果物で、選んだ園の、保持期限内のものだけを受け付け、ほかは 404。本文やファイル名など、ほかの欄を付けると 400 |
| `save` | 下書きを版として保存したとき（`create_version: true`）。自動保存（`create_version` なし・false）は数えない |
| `share` | 園へ共有したとき |

同じ成果物を何度コピー・保存しても行は増えず、最初の時刻が残る。手で書いたメール（AI 結果ではない）のコピー、メール画面で元の出力を入力欄へ移してからのコピー、ほかの人の共有物のコピー、画像の PNG の保存は数えない。

記録は、元の書き込み（AI Run の確定、版の保存、共有）と同じ D1 の batch で書く。表がないと書き込み全体が失敗するため、deploy の前に migration を当てる。記録の文は条件つきで、対象の結果が読めない状態（保持期限切れ、結果の参照がない Run など）のときは元の書き込みだけが成功し、記録は残らない。

`generated` の時刻は Run が `succeeded` になった時刻。確定時の Usage が不明で、後の照合で初めて `succeeded` になった Run は、照合した時刻で数える（確定と照合が週をまたぐと、照合の週に入る）。

アカウントを削除しても、この表の行は消さない。利用者を指す列がなく、園の記録として本文なしのまま残す。

## 数え方

- 週は日本時間の月曜 0:00 から日曜 24:00 まで。
- 週次利用園数：その週に `generated` がある園の数（重複なし）。
- 成果物の再利用率：その週に生成した成果物のうち、生成から7日以内（ちょうど7日を含む）に `copy`・`save`・`share` のどれかがあった割合。成果物 ID で重複を除く。成果物が0件の週は `null`。
- 週の終わりから7日たつまでは、再利用が増えうるため `reuse_window_closed` が `false`。
- 再利用率と App ごとの内訳（`by_feature`）は文章の App だけで数える。画像の App（ぬりえ・イラスト）は、いまはコピー・保存・共有の記録がないため、利用園数にだけ入れて再利用率の分母には入れない。
- 計測は migration を当てた後の `generated` から始まる。`measured_since` は最初の `generated` の時刻で、週の始まりより後なら `complete_week` が `false`（その週は途中からしか数えていない）。
- テスト用の園（`organization_states.is_test = 1`）は、分母にも分子にも、`measured_since` にも入れない。印は今の値で判定するので、後から付けると過去の週からも外れる。園の行が消えると印も消えるため、消えた園は数えに入る。
- 印は運営者が `mark-test` で付けたものだけ。`scripts/verify-app.mjs` などの seed が作った園は印がないので、ローカルで集計を見るときは先に `mark-test` で外す。

## 使い方

先に `pnpm exec tsc -b` で apps/api をビルドする。

```bash
# 直前に終わった週（ローカル D1）
node scripts/ops-kpi.mjs weekly

# 週を指定する（月曜の日付）。remote は読むだけなので確認の引数は要らない
node scripts/ops-kpi.mjs weekly --week 2026-12-14 --remote --config ~/minori/wrangler.dev.resolved.jsonc

# 園をテスト用にする・外す。監査ログ（organization.test_flag.set・organization.test_flag.cleared、result は success、実行者の列は bootstrap-owner と同じく空）に残す。園の状態の版は進めない
node scripts/ops-kpi.mjs mark-test --organization-id <園 ID> --test true
node scripts/ops-kpi.mjs mark-test --organization-id <園 ID> --test false --remote --confirm-database minori-v2-dev --config ~/minori/wrangler.dev.resolved.jsonc
```

remote への書込みは本人が行う。remote の設定ファイルの作り方は [owner-bootstrap.md](owner-bootstrap.md) と同じ。

## 試験

- `apps/api/tests/artifact-usage-kpi.test.mjs`：コピー・保存・共有の記録と拒否（画像・他人・他園を含む）、自動保存を数えないこと、同じ成果物の操作を1件に数えること、JST の週の境界（Fake clock の時刻）、7日の窓と確定の時刻、画像を再利用率に入れないこと、テスト用の園の除外と監査、印の競合。
- `apps/api/tests/ai-run-completion.test.mjs`：確定・照合で `generated` が1件だけ残り、失敗では残らないこと。
- `apps/api/tests/no-body-observation.test.mjs`（T-LOG-01）：記録した行に本文・ファイル名・Token が出ないこと。
- `tests/ops-kpi.test.mjs`：CLI の引数と、ローカル D1 での集計とテスト用の印。
- 印の処理は `apps/api/src/domain/ops/test-organizations.ts`、CLI が共有する D1 の開き方は `scripts/d1-operator.mjs`。
