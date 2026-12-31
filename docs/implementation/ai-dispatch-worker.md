# AI dispatch worker（local bounded seam）

対象Issue: HIRANO-375

対象要件: REQ-AI-01、REQ-AI-02、REQ-API-02、REQ-API-03

対象Test ID: T-DISPATCH-01、T-RETRY-01

## 目的と範囲

`apps/api/src/domain/ai/dispatch-worker.ts` の `runLocalAiDispatchWorker` は、
HTTP受付後に永続化された `ai_dispatch_outbox` を、明示的に呼び出された1回の
bounded local D1処理として実行する。候補列挙、lease claim、Provider実行、
結果・Usage確定までを既存 `DurableAiRepository` の状態機械へ接続する。

このスライスはCloudflare Queue、scheduled handler、公開API、remote binding、
実Provider、実鍵、送信、請求を追加しない。既存のPOST受付もこのworkerを呼び出さず、
synthetic Providerはlocal検証用の明示した既定値である。

## 実行境界

1. `listDispatchCandidates` は最大100件のpending候補を `updated_at` と
   `dispatch_key` で安定順序に列挙する。主体が `active` でない、外部 AI の許可が無い、
   入力本文が期限内でないRunは、いま実行できないので列挙しない（[待ったまま期限が
   来たときの扱い](ai-run-domain.md#実行できないまま期限が来た-run)）。claim前にcancelledと
   なったqueued候補と、期限切れleased候補（cancelledを含む）は、条件によらず回収候補として
   列挙する。
2. pending候補はlease token付きでclaimし、Run／Attemptのscopeと状態を再読する。
   Provider未呼出でcancelledを観測した場合は、ゼロの既知原価でUsage holdを同一batch
   releaseし、Provider中または受付不明はunknown／reconciliationへ閉じる。
3. Provider呼出し直前に、受付時のSession・認可snapshotを再利用せず、現在の
   user、organization、membership stateを再読する。`active` でなければProviderを
   呼ばず、`provider_not_called` としてleaseをpendingへ戻す。
4. 入力本文はProvider直前にも `retention_expires_at > now` を再検査する。
5. Providerが例外、受付結果不明、不正shapeを返した場合は `unknown` とし、Usage原価を
   0へ丸めず、`reconciliation_pending` の照合待ちへ閉じる。Provider結果のreason／codeは
   既存orchestratorのallowlistへ正規化し、未知値は `provider_result_invalid` など固定値へ
   閉じる。空白だけの成功本文は `empty_output` のrepairable failureへ変換する。
6. Provider後にもRun、現在の主体state、入力保持期限を明示clockで再読する。削除・停止・
   退園・保持満了を観測した場合、成果物を公開せずProvider結果を `unknown` とする。
7. 成功結果の保存と既知Usageの精算は `finalizeDispatch` の同一D1 batchへ渡す。非同期の
   結果保持ポリシー後に現在時刻・入力保持・lease・結果TTLを再検証し、batch guardでも
   `ai_run_inputs` のRun／organization／user scopeと保持期限を再検証する。tenant lifecycle
   3表が揃わないschemaはfail-closedする。
   finalize guardはRun／Attempt／leaseだけでなく、現在のuser・organization・membership
   がactiveであることと重複member不整合がないことを原子的に再確認する。Repositoryの
   trusted server-only clockはUsage予約の非同期pre-read後、同期の終端処理開始時に一度だけ
   評価し、同じcommit時刻をUsage eventと最終statement factoryのinput／lease／result TTL guard、
   Run確定へ伝播する。これによりworker側のfresh read後にlogical clockが進んでも、古い時刻で
   公開・精算しない。
8. lease期限切れやtoken競合は再実行可能な成功へ読み替えず、既存のunknown／contended
   契約へ閉じる。結果確定後の再dispatchは行わない。

## 機械的失敗からの Attempt 2（HIRANO-785、REQ-AI-04／T-RETRY-01）

昇格の規則は `escalation.ts` の `mayStartFallbackAttempt` 1か所にあり、`executeAiRun` と dispatch worker の両方が使う。Attempt 1 の結果が `repairable_failure`（schema_invalid、required_field_missing、constraint_violation、missing_citation、empty_output、temporary_failure）のときだけが候補で、refused・恒久エラー・受付不明・Provider 例外と Attempt 2 の結果は候補にならない。

候補になり、worker の `fallback` が Attempt 2 の provider／model／原価枠を返し、Attempt 1 の原価が既知のとき、`DurableAiRepository.escalateDispatch` が1つの D1 batch で次を確定する。

1. Usage の `escalate` event（Attempt 1 の原価を台帳へ、予約は Attempt 2 の原価枠へ。上限を超えれば確定しない）
2. Attempt 1 の dispatch を `completed`、Attempt 1 を `failed`
3. 同じ Run に Attempt 2（`attempt_number = 2`、`queued`）と dispatch `<runId>:attempt:2`（`pending`）

guard は lease・主体の現在 state・入力保持期限に加え、Attempt 1 であることと、その Run に Attempt 2 以上がまだ無いことを確かめる（`ai_attempts` の CHECK も attempt_number を1〜2に限る）。Run は終端にせず `running` のまま進み、同じ worker の呼び出しで Attempt 2 の dispatch を続けて処理する。途中で止まっても Attempt 2 は通常の pending 候補として次の実行が拾う。

昇格しないときは Attempt 1 の失敗としてそのまま終え、Attempt 1 の理由を outcome に残す。行き先が無い（`fallback` 未指定・null、または Attempt 1 と同じ provider／model）ときは、record の reason も今までどおり Attempt 1 の理由だけにする。行き先があって昇格しなかったときは reason を `<理由>:<昇格しなかった訳>` にする（`attempt_cost_unknown`：Attempt 1 の原価が不明で照合待ちへ。`fallback_quota_exceeded`：追加予約が上限を超える。`fallback_cost_stopped`：画像の追加予約が園の月の止める額を超える。`fallback_state_changed`：lease や Run が変わった。`fallback_failed:<例外名>`：昇格の処理が例外で終わり、読み戻しても Attempt 2 が保存されていない）。D1 batch は原子的なので、Attempt 2 が保存されていなければ昇格は確定していない。読み戻し自体が失敗したときだけ、結果不明として `fallback_authorization_unknown` で `failed` にする。どの場合も Attempt 2 の Provider は呼ばない。worker の `signal` が中断済みなら、Attempt 2 は同じ呼び出しで続けず次の実行に任せる。本番の Worker（`worker-runtime.ts`）はまだ `fallback` を渡さない。Attempt 2 に使うモデルと原価枠は実 Provider の接続（HIRANO-610）で決める。

`apps/api/tests/ai-dispatch-escalation.test.mjs` が、昇格して同じ実行で結果まで進むこと、昇格直後に止まったときの照合と再開、Attempt 2 の失敗で3回目が無いこと、Provider 結果の全18分類で昇格が機械的失敗の6種だけであること、上限超過・行き先なし・同じモデル・原価不明で昇格しないこと、昇格の batch の失敗で Attempt 1 の理由のまま終えること、Attempt 2 待ちの取り消しと Attempt 2 の受付不明を local D1 で確かめる（9件）。

## Usageと結果保持

Provider cost quoteがサーバー側で再計算可能な場合だけ既知Usageとして確定する。
未指定・不正・Provider／model不一致のquoteは `unknown` とし、既存の照合待ち契約を使う。
成功結果はserver-selectedの保持期限を要求し、期限切れまたは不正な保持値は公開せず
unknownへ閉じる。結果本文は既存の64KiB／8,192 UTF-16 code unit制限を通過した場合だけ
`ai_run_results` へ保存される。

## 検証

`apps/api/tests/ai-dispatch-worker.test.mjs` はlocal Miniflare D1と合成Providerだけを使い、
次を確認する。

- synthetic Providerによるclaim・結果保存・Usage settle
- 停止中の利用者のRunを候補に入れないこと
- claimの直後に利用者が停止したときのProvider未呼出とlease release
- Provider後のmembership停止によるunknown・結果非公開
- Provider後の入力保持期限満了によるunknown・原価照合待ち
- finalize直前のorganization停止を原子的guardで拒否し、unknownへ閉じること
- streaming Runの継続処理、空白成功の `empty_output` 化、未知Provider結果の固定値化
- 非同期保持ポリシー後の入力・lease再検証、Usage pre-read中のcommit clockによる
  input／lease／result TTL拒否（成功・失敗）、claim前cancelledのUsage release、Provider後cancelledのunknown化

対象検査:

```sh
pnpm exec tsc -b apps/api --pretty false
pnpm exec oxlint apps/api/src/domain/ai/authorization.ts apps/api/src/domain/ai/dispatch-worker.ts apps/api/src/domain/ai/persistence.ts apps/api/tests/ai-dispatch-worker.test.mjs
node --test apps/api/tests/ai-dispatch-worker.test.mjs
```

実Provider、実Usage、remote D1／Queue、公開routeからのworker起動、E2Eは別Gateとして
未実施である。
