import { ProviderApiKey, resolveAiKeyring, sealProviderApiKey } from "../../dist/domain/ai-keys/encryption.js";

export async function insertOrganizationAiKey(database, bindings, { organizationId, apiKey, provider = "google", status = "usable", now = Date.now() }) {
  const resolution = await resolveAiKeyring(bindings);
  if (resolution.kind !== "ready") throw new Error("園のキーを暗号化する鍵が無い");
  const credentialId = crypto.randomUUID();
  const sealed = await sealProviderApiKey(resolution.keyring, { credentialId, organizationId, provider }, new ProviderApiKey(apiKey));
  await database.prepare(`INSERT INTO organization_ai_credentials
    (id, organization_id, provider, ciphertext, iv, key_version, status, state_version, registered_at_ms, confirmed_at_ms, paid_key_confirmed_at_ms)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`)
    .bind(credentialId, organizationId, provider, sealed.ciphertext, sealed.iv, sealed.keyVersion, status, now, now, provider === "google" ? now : null).run();
  return credentialId;
}
