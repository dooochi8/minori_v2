import { EXTERNAL_AI_CONSENT_SCOPE, EXTERNAL_AI_CONSENT_VERSION } from "@minori/contracts";

export function externalAiConsentStatement(database, userId, recordedAtMs = Date.now()) {
  return database
    .prepare("INSERT OR IGNORE INTO consent_records (id, user_id, purpose, resource_scope, consent_version, recorded_at_ms) VALUES (?, ?, 'external_ai', ?, ?, ?)")
    .bind(`external-ai-${userId}`, userId, EXTERNAL_AI_CONSENT_SCOPE, EXTERNAL_AI_CONSENT_VERSION, recordedAtMs);
}
