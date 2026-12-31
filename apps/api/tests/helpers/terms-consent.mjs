import { CONSENT_DOCUMENT_KINDS, CURRENT_CONSENT_VERSIONS } from "@minori/contracts";

export function termsConsentStatements(database, userId, recordedAtMs) {
  return CONSENT_DOCUMENT_KINDS.map((kind) => database
    .prepare("INSERT INTO consent_records (id, user_id, purpose, resource_scope, consent_version, recorded_at_ms) VALUES (?, ?, 'terms_privacy', ?, ?, ?)")
    .bind(`current-${kind}-${userId}`, userId, kind, CURRENT_CONSENT_VERSIONS[kind], recordedAtMs));
}
