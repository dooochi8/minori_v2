# HIRANO-501 残したコードコメントの一覧

2026-11-15 JST。harness の code-comment ルールで baseline に残るコメントを、判断用に分類した。件数は #222 の数え方（出現ごと）による。#222 の上限 415 件から、名前・型・関数分割で置き換えられるものを除いて 397 件になった。残りは、型や lint で表せない契約・セキュリティ上の理由・外部仕様の記述が中心で、削除すると失われる情報がある。

各コメントを (a) 残す（例外として許可）、(b) 型・試験・ADR へ移して消す、(c) 不要として消す、のどれにするかを人間が判断する。

## ポート・永続化の契約（原子性・冪等性・期限・再試行）（252 件）

### apps/api/src/domain/ai/dispatch-worker.ts（32 件）

- L57: `/** The local D1 binding. No Queue, remote binding, or HTTP route is added. */`
- L59: `/** Required only for explicitly configured image features. */`
- L62: `/** Explicit UTC clock; tests and local harnesses must provide this seam. */`
- L64: `/** Maximum number of candidates read and processed by one explicit run. */`
- L66: `/** Active lease duration for one local claim. */`
- L68: `/** Provider output ceiling passed to the synthetic or injected adapter. */`
- L70: `/** The user-credit quantity to settle for an explicit successful result. */`
- L72: `/** A server-selected result retention expiry; never inferred by the worker. */`
- L76: `/** Optional versioned synthetic Usage quote. Missing or invalid means unknown. */`
- L80: `/** Optional local adapter factory. The default is deterministic and offline. */`
- L100: `/**`
- L101: `* A deterministic, offline-only ProviderAdapter for local worker verification.`
- L102: `* It does not call a network, inspect secrets, or claim production quality.`
- L103: `*/`
- L124: `/**`
- L125: `* Explicitly runs a bounded local outbox slice. The HTTP acceptance endpoint`
- L126: `* does not call this function; a later Queue or scheduled integration must`
- L127: `* choose its own deployment boundary after the local contract is accepted.`
- L128: `*/`
- L235: `// Re-read the owner-bound Run, input retention, and current lifecycle state`
- L236: `// immediately before invoking the Provider. The acceptance snapshot is not`
- L237: `// an execution authorization for a queued dispatch.`
- L278: `// Re-read before resolving the Provider, then again after the factory below;`
- L279: `// a local factory is an execution boundary and may observe or trigger state`
- L280: `// changes before the adapter is invoked.`
- L411: `// Provider completion is not enough to publish. Re-read the Run, input`
- L412: `// retention, and current principal state after the Provider returns. If a`
- L413: `// deletion, suspension, leave, or retention expiry raced the call, retain`
- L414: `// the outcome as unknown instead of publishing or releasing it as free.`
- L498: `// The retention policy may be asynchronous. Re-read every execution`
- L499: `// precondition after it returns; the earlier clock/input/lease snapshot is`
- L500: `// no longer authoritative.`

### apps/api/src/domain/ai/image-artifact.ts（2 件）

- L35: `// D1 may have committed even when its acknowledgement was lost.`
- L49: `// A lost acknowledgement is not a reason to overwrite or generate again.`

### apps/api/src/domain/ai/image-staging.ts（3 件）

- L14: `/** Receipts confirmed as purged, including an already absent R2 object. */`
- L60: `/** Explicit maintenance; published images remain under the normal file lifecycle. */`
- L92: `// Keep the tombstone: a delayed R2 write/acknowledgement can be found by a later sweep.`

### apps/api/src/domain/ai/input-retention.ts（31 件）

- L1: `/**`
- L2: `* Explicit, bounded maintenance for private AI request bodies.`
- L3: `*`
- L4: `* This module is intentionally not mounted by the HTTP transport. Its factory`
- L5: `* is for a trusted internal caller that already owns the tenant scope. The`
- L6: `* service never reads or reports 'input_json'; it only deletes a row after a`
- L7: `* retention and ownership compare-and-delete succeeds.`
- L8: `*/`
- L27: `/** Required tenant scope. A sweep never runs without an organization. */`
- L29: `/** Optional narrower owner scope for a trusted internal caller. */`
- L31: `/** Canonical UTC clock value; defaults to the service clock. */`
- L33: `/** Maximum candidates returned from D1. The hard upper bound is 100. */`
- L35: `/** Keyset cursor returned by a preceding completed page. */`
- L40: `/** Number of rows returned by the bounded D1 candidate query. */`
- L42: `/** Number of rows whose body was deleted by a successful CAS. */`
- L44: `/** Malformed rows, scope conflicts, expiry races, or already deleted rows. */`
- L46: `/** The next keyset position, or null when the page reached its end. */`
- L51: `/** Counts known before the failed candidate mutation was resolved. */`
- L55: `/** Retry from this cursor; replay is safe because DELETE is CAS guarded. */`
- L79: `/** Test-only clock seam; production defaults to a canonical UTC clock. */`
- L91: `/**`
- L92: `* A dispatch that can still be claimed, or a Run that has not reached a`
- L93: `* terminal status with settlement, is not a deletion candidate. The same`
- L94: `* predicate is repeated on the DELETE so a claim that lands after the read`
- L95: `* cannot commit a body removal on its own.`
- L96: `*/`
- L262: `// Deliberately project metadata only. The private body is never a`
- L263: `// candidate-query, report, or log field.`
- L371: `// The tombstone insert and the DELETE commit together. A lost response`
- L372: `// may already have removed the body, so the caller must not treat it as`
- L373: `// a clean zero and must retry from the same cursor.`

### apps/api/src/domain/ai/persistence-private.ts（6 件）

- L382: `/**`
- L383: `* Defers the trusted finalization clock until Usage has completed its own`
- L384: `* asynchronous reservation read. The same cached timestamp is then used by`
- L385: `* the Usage event and the AI transaction guard, so an expiry observed during`
- L386: `* either pre-read aborts the whole D1 batch.`
- L387: `*/`

### apps/api/src/domain/ai/persistence.ts（55 件）

- L72: `/** The API boundary must derive this fingerprint from the authenticated request payload. */`
- L77: `/** Canonical, bounded request payload kept in the private input table. */`
- L79: `/** Server-selected retention expiry for the private request payload. */`
- L81: `/** Snapshot repeated by the atomic D1 authorization guard. */`
- L138: `/** Server-resolved current organization scope; never take this from the Run body. */`
- L140: `/** Server-resolved current user scope; never take this from the Run body. */`
- L142: `/** Current server time. Expiry is exclusive: retention_expires_at <= now is unreadable. */`
- L175: `/**`
- L176: `* A dispatch whose Provider outcome is unknown can only release its`
- L177: `* reservation. Settling requires a durable result and therefore belongs to`
- L178: `* finalizeDispatch, not the unknown-outcome path.`
- L179: `*/`
- L183: `/** Unknown Provider acceptance must be recorded in Usage in the same batch. */`
- L190: `/** Optional stale-lease identity; the sweeper may close by dispatch key after expiry. */`
- L192: `/** Unknown Provider acceptance must be recorded in Usage in the same batch. */`
- L199: `/** Known zero Provider usage because the Provider was never invoked. */`
- L236: `/** Worker finalization must keep the durable private input in scope. */`
- L241: `/** Trusted server clock sampled at the final atomic Usage statement boundary. */`
- L438: `/**`
- L439: `* Lists a bounded snapshot of locally runnable outbox rows.`
- L440: `*`
- L441: `* Pending rows are claimable only while their Run and Attempt are still`
- L442: `* active. A queued cancelled Run is also returned so the worker can release`
- L443: `* its reservation without invoking the Provider. An expired lease is`
- L444: `* returned as a recovery candidate so a new worker can mark the Provider`
- L445: `* outcome unknown instead of redelivering it.`
- L446: `* This is intentionally an explicit local-worker seam; it does not publish`
- L447: `* a Queue or change the HTTP acceptance route.`
- L448: `*/`
- L650: `/**`
- L651: `* Closes a queued dispatch whose Run was cancelled before claim. This keeps`
- L652: `* the low-level claim contract terminal-safe while giving the local worker a`
- L653: `* single atomic path to release the reservation without invoking a Provider.`
- L654: `*/`
- L702: `/**`
- L703: `* The old completion API had no Usage event and could leave a Run and`
- L704: `* reservation unfinished. Keep the symbol for source compatibility, but`
- L705: `* fail closed so callers must use finalizeDispatch instead.`
- L706: `*/`
- L778: `/**`
- L779: `* Atomically closes a claimed dispatch with its terminal Usage event.`
- L780: `*`
- L781: `* A committed result becomes succeeded even when Provider Usage is unknown.`
- L782: `* Settlement stays reconciliation_pending until reconcileRun confirms the`
- L783: `* cost, and the result remains readable (D-4-3). Refusal, empty output, and`
- L784: `* other terminal failures release the user credit. The lease must still be`
- L785: `* active, so an expired worker cannot finalize or duplicate a Provider call.`
- L786: `*/`
- L857: `// Usage re-reads its source-event receipt after an ambiguous batch response.`
- L870: `/**`
- L871: `* Applies a previously unknown Provider cost without dispatching again.`
- L872: `* Usage's reservation version and source-event receipt are the idempotency`
- L873: `* gate; the Run is moved to a terminal settled state in the same D1 batch.`
- L874: `*/`
- L1095: `/** Production finalization requires the complete tenant lifecycle schema. */`

### apps/api/src/domain/files/idempotency.ts（11 件）

- L10: `// Keep the durable claim lease shorter than the 15-minute upload window. A`
- L11: `// worker that dies after creating pending metadata can then be taken over`
- L12: `// while the reserved upload is still reusable; later expiry remains closed on`
- L13: `// the same file ID instead of creating a new receipt.`
- L39: `/** Test-only clock seam; production defaults to Date.now. */`
- L352: `// D1 batches run on one SQLite connection. The second DELETE uses`
- L353: `// changes() so a zero-row pending DELETE cannot release the claim.`
- L407: `// The batch may have committed before the worker observed the`
- L408: `// exception. Do not issue a second unscoped cleanup operation.`
- L542: `// A unique-key race is resolved by the next read. Other D1 errors`
- L543: `// also remain fail-closed after the bounded retry loop.`

### apps/api/src/domain/files/index.ts（7 件）

- L153: `/** Trusted server reservation used to recover a durable idempotency claim. */`
- L163: `/** Complete/get derive the organization from the persisted file metadata. */`
- L190: `/** Recheck an initialization replay without reading R2 or changing state. */`
- L699: `// The rejected metadata remains fail-closed; orphan cleanup is a separate retryable gate.`
- L836: `// D1 may have applied the INSERT before the worker observed an`
- L837: `// exception. The caller must retain its durable claim and reconcile`
- L838: `// the reserved file ID instead of rolling back to a new ID.`

### apps/api/src/domain/files/lifecycle.ts（6 件）

- L48: `/** Receipt identity returned by the matching deletion request. */`
- L50: `/** File revision captured when that deletion generation entered deleted. */`
- L84: `/** Candidates left in a retryable state after R2 or D1 failure. */`
- L86: `/** Candidates lost to a concurrent worker or invalid row. */`
- L725: `// Leave the row in purging. The stale-claim lease makes a later sweep`
- L726: `// retry it without claiming that R2 and D1 were atomic.`

### apps/api/src/domain/files/maintenance.ts（18 件）

- L128: `/** A testable, request-scoped clock. Defaults to the service clock. */`
- L130: `/** Maximum rows touched by one invocation. The hard upper bound is 100. */`
- L132: `/**`
- L133: `* Keyset position from a previous page. Pass the returned nextCursor until`
- L134: `* it becomes null, then start a new sweep without a cursor.`
- L135: `*/`
- L140: `/** Number of rows returned by the bounded D1 candidate query. */`
- L142: `/** Number of rows whose current D1 state was confirmed as rejected. */`
- L144: `/** Number of R2 delete calls that completed successfully. */`
- L146: `/** Invalid rows or CAS losses that were left untouched. */`
- L148: `/** R2 deletes that failed after D1 rejection was durably recorded. */`
- L150: `/** The next keyset position, or null when this sweep reached its end. */`
- L165: `/** Test-only clock seam; production defaults to Date.now. */`
- L382: `// A competing initializer/completer/maintenance worker won the CAS.`
- L383: `// The object is deliberately left alone because its current owner is`
- L384: `// no longer known to this invocation.`
- L393: `// D1 is already fail-closed. Keep the rejected row and retry R2 on a`
- L394: `// later bounded invocation; no rollback is possible across D1/R2.`

### apps/api/src/domain/files/presigned-upload.ts（6 件）

- L40: `/** Signing is local crypto only. Never calls AwsClient.fetch or the S3 endpoint. */`
- L66: `// SigV4 has second precision. Never round expiry past the D1 deadline.`
- L72: `// The key already contains encoded tenant segments; encode percent signs`
- L73: `// again so S3 addresses that exact stored key, not a decoded alternative.`
- L85: `// aws4fetch excludes Content-Type/Length unless explicitly enabled.`
- L95: `// Never expose credentials, request URLs, or the SDK's error text.`

### apps/api/src/domain/usage/reconciliation.ts（11 件）

- L20: `/** Maximum number of rows read from each immutable/projection source. */`
- L101: `/** 'not_recorded' is distinct from a recorded zero; 'partial' is never a success. */`
- L225: `/**`
- L226: `* Read-only reconciliation of immutable usage sources against quota_balances.`
- L227: `*`
- L228: `* This is intentionally not mounted to HTTP and never writes to D1. A result`
- L229: `* with 'status: partial' or 'status: needs_reconciliation' must not be treated`
- L230: `* as a successful accounting reconciliation.`
- L231: `*/`
- L256: `/** Alias that makes the diagnostic intent explicit for trusted callers. */`
- L266: `/** Narrow adapter boundary for callers that are already trusted to inspect D1. */`

### apps/api/src/domain/usage/repository.ts（7 件）

- L54: `/**`
- L55: `* Statements that must commit together with a Usage event transition.`
- L56: `*`
- L57: `* Callers use the resulting reservation in their statements; the previous`
- L58: `* reservation is exposed so a caller can add an optimistic guard without`
- L59: `* re-reading the database in a second transaction.`
- L60: `*/`

### apps/api/src/transport/ai-runs/acceptance-router.ts（2 件）

- L60: `/** Feature-specific server-owned schema gate. Must return the literal true. */`
- L79: `/** Missing configuration intentionally makes this route unavailable (503). */`

### apps/api/src/transport/ai-runs/durable-repository.ts（1 件）

- L26: `/** Server clock used for result retention; it must return canonical UTC. */`

### apps/api/src/transport/ai-runs/router.ts（2 件）

- L70: `/** Only the repository may attest that an existing scoped result expired. */`
- L139: `/** Must re-read the current Session and membership snapshot server-side. */`

### apps/api/src/transport/files/router.ts（43 件）

- L57: `/** Server-reserved file ID reused when a claim is recovered after a crash. */`
- L59: `/** Opaque per-attempt token; the port scopes all state transitions to it. */`
- L61: `/**`
- L62: `* Atomically commits this claim. The port must reject a token from another`
- L63: `* organization/user/key and must make commit idempotent for this token.`
- L64: `*/`
- L66: `/**`
- L67: `* Atomically aborts this claim and releases its key for retry. This is`
- L68: `* mandatory: the port must back it with a scoped abort and a lease/expiry so`
- L69: `* a worker crash cannot permanently reserve an idempotency key.`
- L70: `*/`
- L72: `/**`
- L73: `* Optional durable cleanup for a pending file. Implementations must delete`
- L74: `* the pending row and release this claim in one token/revision-scoped`
- L75: `* transaction. Legacy in-memory ports may omit this seam.`
- L76: `*/`
- L94: `/**`
- L95: `* Initialization cannot safely use a process-local map. The parent app may`
- L96: `* inject a durable implementation once the file idempotency schema is ready;`
- L97: `* without it this route refuses to create a pending row.`
- L98: `*/`
- L106: `/** Resolve server-only signer configuration per request, never from its body. */`
- L119: `/** Current time in epoch milliseconds; injected for deterministic tests. */`
- L121: `/** HTTPS origin allowed for the injected signer result. */`
- L124: `/** Required for initialization; an absent authorizer is fail-closed. */`
- L128: `/** Optional test seam and future trusted service factory. */`
- L132: `/** Durable test/production port; absent means initialization is unavailable. */`
- L134: `/** Request-binding factory for a durable D1 port owned by the parent app. */`
- L414: `// A broken port contract must remain fail-closed. The port owns lease`
- L415: `// expiry/reconciliation if this abort itself cannot be acknowledged.`
- L431: `// The durable batch has an unknown outcome. Do not issue a second`
- L432: `// rollback or an unscoped DELETE; the claim/lease owns reconciliation.`
- L436: `// Legacy in-memory ports have no cross-worker durable takeover. Keep their`
- L437: `// existing behavior, but only delete after their rollback was acknowledged.`
- L468: `// The pending row remains inaccessible; cleanup is a separate maintenance`
- L469: `// concern and must never turn a failed signer into a success response.`
- L541: `// Explicit dependency injection remains a server/test-only override.`
- L760: `// Commit rejection is an unknown outcome: the durable port may have`
- L761: `// applied the response before the error reached this worker. Keep both`
- L762: `// pending metadata and the claim for replay/reconciliation; never`
- L763: `// delete or rollback a possibly committed operation.`
- L766: `// A committed receipt must survive a late failure; retry still rechecks`
- L767: `// current authorization and never creates a second file under this key.`

### apps/api/src/transport/files/upload-dependencies.ts（3 件）

- L5: `/** Optional server-only settings; no default credentials or enabled Feature. */`
- L23: `// Core 6 specifies image input only for unlimited. Do not silently enable`
- L24: `// text forms or infer upload permission from an arbitrary feature_id.`

### packages/db/src/schema.ts（6 件）

- L281: `// Kept separate from generated Better Auth tables: this is the atomic`
- L282: `// application workflow, and the raw Organization invitation API stays closed.`
- L692: `// 下書き・共有の作成は成果物ID（result_reference）から本文を引くため、全件走査にしない。`
- L930: `/** Durable receipt for the user deletion grace window and physical purge. */`
- L978: `/** Short-lived D1 assertion visible to the deleted -> ready cancel trigger. */`
- L1003: `/** Reserves a file identity before the pending object row is created. */`

## 認可・セキュリティ・個人情報（81 件）

### apps/api/src/auth-rate-limit.ts（11 件）

- L98: `/**`
- L99: `* Atomically consumes one email and one source quota in the same D1 batch.`
- L100: `*`
- L101: `* The table stores only HMACs, not the email address or client address. Once a`
- L102: `* dimension reaches its limit, its count is held at limit + 1 so every later`
- L103: `* request in the same window remains rejected without unbounded growth.`
- L104: `*/`
- L234: `/**`
- L235: `* Cloudflare supplies this header at the edge. Forwarded headers are`
- L236: `* intentionally ignored because they are client-controlled at the app edge.`
- L237: `*/`

### apps/api/src/domain/ai/authorization.ts（11 件）

- L165: `/**`
- L166: `* Read the current auth and membership snapshot. The returned versions and`
- L167: `* timestamps are later repeated by the atomic acceptance guard; this read is`
- L168: `* only a preflight for a useful 401/403/503 response.`
- L169: `*/`
- L265: `/**`
- L266: `* Reads only the current lifecycle state needed by a durable AI dispatcher.`
- L267: `* A queued dispatch may outlive the session that accepted it, so this must be`
- L268: `* called at each provider/finalization boundary instead of reusing a session`
- L269: `* authorization snapshot.`
- L270: `*/`

### apps/api/src/domain/tenancy/invitation-service.ts（1 件）

- L30: `/** The raw token is only available to the injected delivery adapter. */`

### apps/api/src/domain/tenancy/management-read-service.ts（2 件）

- L7: `/** Transport safety limits, not business membership or invitation quotas. */`
- L542: `/** Reuse the current-session/manager boundary without reading member PII. */`

### apps/api/src/domain/tenancy/organization-service.ts（7 件）

- L213: `/**`
- L214: `* Read the caller's current organization memberships.`
- L215: `*`
- L216: `* The caller-provided session is only a lookup hint. Every lifecycle row is`
- L217: `* read again from D1 before any organization is returned. A missing or`
- L218: `* ambiguous lifecycle row therefore never becomes an empty successful list.`
- L219: `*/`

### apps/api/src/transport/tenancy/invitation-router.ts（6 件）

- L26: `/** Resolve and verify the Better Auth session at the parent boundary. */`
- L31: `/** Same-origin policy for all state-changing invitation operations. */`
- L36: `/** Parent-owned bounded JSON reader (the default app caps it at 4 KiB). */`
- L38: `/** Fake/local delivery in tests; production wiring must provide the adapter explicitly. */`
- L40: `/** Injectable server clock for deterministic tests. */`
- L180: `// Workerd and the dev proxy present a body-less POST or DELETE as a zero-length stream.`

### apps/api/src/transport/tenancy/management-router.ts（6 件）

- L18: `/** Resolve the current Better Auth session at the parent app boundary. */`
- L23: `/** Optional same-origin policy. Read-only requests may omit Origin. */`
- L28: `/** Injectable server clock for deterministic local tests. */`
- L62: `// Same-origin browser GETs may omit Origin. Authentication, current`
- L63: `// membership, and manager role remain mandatory; an explicit Origin is`
- L64: `// still checked by the parent policy to avoid cross-origin disclosure.`

### apps/api/src/transport/tenancy/membership-router.ts（4 件）

- L21: `/** Resolve the current Better Auth session at the parent application boundary. */`
- L26: `/** Return true only for a request accepted by the parent same-origin policy. */`
- L31: `/** The parent owns the bounded (4 KiB) request-body reader. */`
- L33: `/** Injectable server clock for deterministic local tests. */`

### apps/api/src/transport/tenancy/router.ts（9 件）

- L11: `/**`
- L12: `* Resolve the Better Auth session at the parent app boundary. The router`
- L13: `* still rechecks this projection against D1 before returning memberships.`
- L14: `*/`
- L19: `/**`
- L20: `* Optional same-origin policy supplied by the parent app. The only route in`
- L21: `* this router is a read-only GET, so CSRF protection is not required by`
- L22: `* itself; a parent may still enforce its shared Origin policy here.`
- L23: `*/`

### apps/client/app/garden-selection.ts（1 件）

- L32: `// A failed remove must not resurrect the candidate during this document's login.`

### apps/client/app/invitations/token.ts（5 件）

- L18: `/** Fragment only: token is never read from query, storage, or a returnTo value. */`
- L37: `/**`
- L38: `* replaceState drops the fragment and keeps the Router history key.`
- L39: `* That same navigation is not a second, token-less link.`
- L40: `*/`

### apps/client/app/offline-lifecycle.ts（17 件）

- L30: `/**`
- L31: `* A different user's activate owns that user's drafts, so sign-in must not`
- L32: `* clear them. The same user's activate only bumps the marker; logout still`
- L33: `* has to finish cleanup or ask for local_cleanup.`
- L34: `*/`
- L48: `/** The marker still names the user this logout was clearing. */`
- L69: `/** Capture the shared marker before starting a session network request. */`
- L71: `/**`
- L72: `* Mark a successfully restored user as active. If another user was left in`
- L73: `* the local marker, clear that user's drafts before exposing this user.`
- L74: `*/`
- L79: `/**`
- L80: `* Remove the old user's drafts and marker. The marker is intentionally kept`
- L81: `* on failure so a later refresh can retry cleanup before another user is`
- L82: `* restored.`
- L83: `*/`
- L188: `// Preserve the last safe cache when storage cannot be read.`

### packages/contracts/src/index.ts（1 件）

- L86: `/** Stable database user identifier. Never a token or session secret. */`

## ブラウザ保存・端末内下書き（IndexedDB・sessionStorage）（26 件）

### apps/client/app/shared-form/leave-save-notice.ts（1 件）

- L31: `// 書けた印をメモリにも残すと、次の読み失敗で案内が二度出る。`

### packages/features/src/offline/indexeddb-offline-draft-store.ts（12 件）

- L55: `/** null means create-only; a number is the revision observed by the caller. */`
- L57: `/** Capture before asynchronous preparation when logout/account switch can race. */`
- L69: `/** Read the last authenticated user marker without storing a token or session payload. */`
- L71: `/** Read the marker identity and its monotonic generation for a CAS ticket. */`
- L73: `/** Atomically clear a previous marker owner and publish the next user marker. */`
- L142: `// 'abort' is the terminal event; keep this handler to prevent silent failures.`
- L229: `// Writers store 0. A non-zero safe integer is still this marker:`
- L230: `// markerGeneration is the CAS counter, and rejecting the row blocks`
- L231: `// cleanup before any delete.`
- L244: `// Marker rows written before CAS support are a safe generation-zero`
- L245: `// legacy ticket. The first successful mutation upgrades the row.`
- L415: `// It may already have aborted or completed.`

### packages/features/src/offline/offline-draft.ts（13 件）

- L48: `/** 信頼されたfeature設定。永続化する下書き自身には含めない。 */`
- L58: `/**`
- L59: `* 'nowMs' と同じ時計読み取りを使う。呼出側は送信直前にサーバーから`
- L60: `* Session と所属を確認し、その結果だけをこのsnapshotへ渡す。`
- L61: `*/`
- L475: `/**`
- L476: `* 永続化adapterから戻ったunknownを検証する。期限切れは復元しない。`
- L477: `* 任意の追加propertyは復元後のmodelへコピーされない。`
- L478: `*/`
- L716: `/**`
- L717: `* 再送してよいかのdomain判定であり、Session・所属の照会自体は行わない。`
- L718: `* allowedでも呼出側は同じrequest内で確認したserverCheckに基づいて送信する。`
- L719: `*/`

## 画面・その他の理由・境界値の説明（38 件）

### apps/api/src/domain/content/text-documents.ts（1 件）

- L88: `/** Text originals stay in ai_run_results. Drafts, explicit versions and shared copies have separate lifetimes. */`

### apps/api/src/domain/usage/read-service.ts（2 件）

- L30: `/** Read-only projection. Missing rows are not evidence of zero cost or an approved plan. */`
- L85: `// A revocation while fetching must discard the data rather than publish it.`

### apps/api/src/index.ts（3 件）

- L55: `/** Server-only dependencies. The default app does not enable unsigned uploads. */`
- L67: `// Two Illust fields of 4096 code points can occupy 98,304 bytes as escaped surrogate pairs.`
- L856: `// Projection corruption is retryable; do not revoke a valid session.`

### apps/api/src/transport/content/router.ts（1 件）

- L16: `/** The parent supplies the bounded TEXT_HTTP_MAX_BYTES JSON reader. */`

### apps/api/src/transport/usage/router.ts（1 件）

- L21: `// This first slice supports only the current JST month, never silently ignores a period filter.`

### apps/client/app/ai-results/model.ts（1 件）

- L185: `/** Re-fetch current GET state before resetting a stale cursor. */`

### apps/client/app/app-shell-model.ts（10 件）

- L59: `/**`
- L60: `* Explicit user actions may refresh a session, but polling and restore must`
- L61: `* never do so. Keeping this as a small stateful boundary makes that contract`
- L62: `* testable without coupling it to a React component.`
- L63: `*/`
- L174: `/**`
- L175: `* Routes mount independently in the SPA. Share only the in-memory throttle`
- L176: `* (never a token or session payload) so a navigation does not become a burst`
- L177: `* of activity writes.`
- L178: `*/`

### apps/client/app/file-upload/model.ts（1 件）

- L76: `/** One in-memory selection/operation. Retrying never silently creates a new file. */`

### apps/client/app/garden-hooks.ts（2 件）

- L18: `/** Server response identity must match the current authenticated Session. */`
- L27: `/** Accepts the choice in memory; true does not guarantee physical storage. */`

### apps/client/app/garden-model.ts（1 件）

- L7: `// These are transport safety limits, not a product-level membership quota.`

### apps/client/app/mail-compose/model.ts（5 件）

- L3: `/** Hash-only and unrelated query changes keep the same editor instance. */`
- L40: `/**`
- L41: `* Clipboard access is kept behind a small boundary so the UI can distinguish`
- L42: `* an empty value, an unavailable API, a rejected permission, and success.`
- L43: `*/`

### apps/client/app/mail-compose/navigation-guard.tsx（1 件）

- L10: `/** Mounted inside the identity/garden/source keyed editor, never above SessionEntry. */`

### apps/client/app/shared-form/persistent-editor.tsx（2 件）

- L83: `// 画面離脱・対象切替の直前の入力は自動保存の待ち時間内でも保存する。結果は表示できないため最善努力に留める。`
- L124: `// 認可待ち中の追加入力も、同じ対象の現在値からコピーする。`

### apps/client/app/text-generation/hooks.ts（5 件）

- L65: `// 受付不明の再確認には同じキーと同じ本文が必要。本文は個人情報を含み得るため端末へ保存せず、このタブのメモリだけに置く。`
- L214: `} catch { /* 残存キーがある間は次のPOSTを閉じる。 */ }`
- L225: `try { sessionStorage.removeItem(receiptKey); session.pendingKey = null; session.pendingRequest = null; session.sending = false; } catch { /* 残存キーがある間は次のPOSTを閉じる。 */ }`
- L234: `try { sessionStorage.removeItem(receiptKey); session.pendingKey = null; } catch { /* 確認済み受付は維持し、残存キーで新しいPOSTだけを閉じる。 */ }`
- L235: `try { (sendOptions?.onAccepted ?? pending.originalOnAccepted)?.(receipt); } catch { /* consumerの例外で確認済み受付をunknownへ変えない。 */ }`

### apps/client/app/usage/model.ts（1 件）

- L61: `/** Keep micro-yen precision, including nonzero amounts smaller than one yen. */`

### packages/contracts/src/usage.ts（1 件）

- L1: `/** Transport bounds, not product quotas or approved prices. */`
