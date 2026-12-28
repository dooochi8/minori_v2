export function providerCostStatement(database, { organizationId, featureId, periodKey, held = 0, consumed = 0 }) {
  return database.prepare(`INSERT INTO quota_balances
      (id, organization_id, user_id, user_scope_key, feature_id, period_key, unit, limit_amount, held_amount, consumed_amount, created_at, updated_at)
    VALUES (?1, ?2, NULL, 'null', ?3, ?4, 'provider_cost_jpy_micros', 1000000000000, ?5, ?6, '2026-09-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z')`)
    .bind(crypto.randomUUID(), organizationId, featureId, periodKey, held, consumed);
}
