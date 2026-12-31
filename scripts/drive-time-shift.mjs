import { sql } from "./sql-literal.mjs";

const EXPIRY_MARGIN_MS = 60 * 1_000;

export function sessionExpiryStatement({ email, absoluteSeconds, idleSeconds }) {
  const shiftMs = Math.max(absoluteSeconds, idleSeconds) * 1_000 + EXPIRY_MARGIN_MS;
  return `UPDATE session SET created_at = created_at - ${shiftMs}, updated_at = updated_at - ${shiftMs} WHERE user_id IN (SELECT id FROM user WHERE email = ${sql`${email}`});`;
}

export function invitationExpiryStatement({ email, organizationId }) {
  const shift = `((expires_at_ms - created_at_ms) + ${EXPIRY_MARGIN_MS})`;
  return `UPDATE tenant_invitations SET created_at_ms = created_at_ms - ${shift}, updated_at_ms = updated_at_ms - ${shift}, expires_at_ms = expires_at_ms - ${shift} WHERE recipient_email = ${sql`${email}`} AND organization_id = ${sql`${organizationId}`} AND status = 'pending';`;
}

export function supportGrantExpiryStatement({ operatorEmail }) {
  const shift = `((expires_at_ms - granted_at_ms) + ${EXPIRY_MARGIN_MS})`;
  return `UPDATE support_access_grants SET granted_at_ms = granted_at_ms - ${shift}, expires_at_ms = expires_at_ms - ${shift} WHERE operator_user_id IN (SELECT id FROM user WHERE email = ${sql`${operatorEmail}`});`;
}
