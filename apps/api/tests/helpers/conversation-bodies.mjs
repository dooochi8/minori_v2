export const DAY_MS = 86_400_000;

export const iso = (epochMs) => new Date(epochMs).toISOString();

export function insertPolicy(database, { organizationId, days, pendingDays, effectiveAt }) {
  return [
    database.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES (?1, ?1, ?1, 1)").bind(organizationId),
    database.prepare(`INSERT INTO organization_retention_policies
      (organization_id, conversation_days, pending_days, pending_effective_at, pending_requested_at, pending_requested_by_user_id, version, updated_at)
    VALUES (?1, ?2, ?3, ?4, ?5, 'owner', 1, ?5)`)
    .bind(organizationId, days, pendingDays, iso(effectiveAt), iso(effectiveAt - 7 * DAY_MS)),
  ];
}

const DISPATCHES = {
  pending: { status: "pending", leased: false },
  leased: { status: "leased", leased: true },
  completed: { status: "completed", leased: false },
  unknown: { status: "unknown", leased: false },
};

export function insertConversation(database, {
  id, organizationId = "garden-a", userId = "user-a", createdAt, expiresAt,
  run = "succeeded", settlement = "settled", dispatch = null, result = run === "succeeded", draft = result, versions = draft ? 2 : 0,
}) {
  const created = iso(createdAt);
  const expires = iso(expiresAt);
  const reference = result ? `result-${id}` : null;
  const statements = [
    database.prepare(`INSERT INTO ai_runs (id, organization_id, user_id, feature_id, operation, idempotency_key, payload_fingerprint, status, settlement_status, result_reference, created_at, updated_at)
      VALUES (?, ?, ?, 'mail', 'run', ?, 'fingerprint', ?, ?, ?, ?, ?)`).bind(id, organizationId, userId, `key-${id}`, run, settlement, reference, created, created),
    database.prepare("INSERT INTO ai_run_inputs (run_id, organization_id, user_id, input_json, retention_expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(id, organizationId, userId, JSON.stringify({ body: `入力の本文-${id}` }), expires, created),
  ];
  if (dispatch !== null) {
    const { status, leased } = DISPATCHES[dispatch];
    statements.push(
      database.prepare("INSERT INTO ai_attempts (id, run_id, attempt_number, provider_id, model_id, status, created_at, updated_at) VALUES (?, ?, 1, 'provider', 'model', 'queued', ?, ?)")
        .bind(`attempt-${id}`, id, created, created),
      database.prepare(`INSERT INTO ai_dispatch_outbox (id, run_id, attempt_id, dispatch_key, status, attempt_count, lease_token, lease_expires_at, last_error_code, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 1, ?, ?, NULL, ?, ?)`)
        .bind(`dispatch-${id}`, id, `attempt-${id}`, `${id}:dispatch`, status, leased ? `lease-${id}` : null, leased ? expires : null, created, created),
    );
  }
  if (result) {
    statements.push(database.prepare("INSERT INTO ai_run_results (run_id, organization_id, user_id, result_reference, content, retention_expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(id, organizationId, userId, reference, `結果の本文-${id}`, expires, created));
  }
  if (draft) {
    statements.push(database.prepare(`INSERT INTO drafts (id, run_id, organization_id, user_id, artifact_id, feature_id, revision, last_version, text, retention_expires_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'mail', 1, ?, ?, ?, ?, ?)`).bind(`draft-${id}`, id, organizationId, userId, reference, versions, `下書きの本文-${id}`, expires, created, created));
  }
  for (let version = 1; version <= versions; version += 1) {
    statements.push(database.prepare("INSERT INTO artifact_versions (draft_id, version, text, saved_by, saved_at) VALUES (?, ?, ?, ?, ?)")
      .bind(`draft-${id}`, version, `版${version}の本文-${id}`, userId, created));
  }
  return statements;
}

export async function readTables(database) {
  const { results } = await database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name").all();
  const contents = await database.batch(results.map(({ name }) => database.prepare(`SELECT * FROM "${name}"`)));
  return Object.fromEntries(results.map(({ name }, index) => [name, contents[index].results]));
}

export async function storedBodies(database) {
  const text = JSON.stringify(await readTables(database));
  return [...new Set(text.match(/(?:入力|結果|下書き|版\d+|共有)の本文-[a-z0-9-]+/gu) ?? [])].sort();
}

export const allBodiesOf = (id) => [`入力の本文-${id}`, `結果の本文-${id}`, `下書きの本文-${id}`, `版1の本文-${id}`, `版2の本文-${id}`];
