import { sha256 } from "./input-validation.js";

const SLUG_PREFIX = "garden-";
const SLUG_HASH_LENGTH = 20;

export async function organizationSlugFor(operationId: string): Promise<string> {
  return `${SLUG_PREFIX}${(await sha256(operationId)).slice(0, SLUG_HASH_LENGTH)}`;
}

export interface OwnedOrganizationAudit {
  readonly action: string;
  readonly targetType: string;
  readonly targetId: string;
}

export interface OwnedOrganization {
  readonly organizationId: string;
  readonly memberId: string;
  readonly name: string;
  readonly slug: string;
  readonly ownerUserId: string;
  readonly actorUserId: string | null;
  readonly operationId: string;
  readonly payloadHash: string;
  readonly audit: OwnedOrganizationAudit;
  readonly nowEpochMs: number;
}

export function ownedOrganizationStatements(database: D1Database, created: OwnedOrganization): D1PreparedStatement[] {
  const now = created.nowEpochMs;
  return [
    database.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES (?, ?, ?, ?)")
      .bind(created.organizationId, created.name, created.slug, now),
    database.prepare(
      `INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms)
       VALUES (?, 'active', 1, ?, ?)`,
    ).bind(created.organizationId, now, now),
    database.prepare("INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, 'owner', ?)")
      .bind(created.memberId, created.organizationId, created.ownerUserId, now),
    database.prepare(
      `INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms)
       VALUES (?, ?, ?, 'active', 1, ?, ?)`,
    ).bind(created.memberId, created.organizationId, created.ownerUserId, now, now),
    database.prepare(
      `INSERT INTO membership_events
         (id, operation_id, payload_hash, organization_id, subject_user_id,
          actor_user_id, member_id_snapshot, event_type, previous_status,
          next_status, previous_role, next_role, occurred_at_ms, recorded_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'joined', NULL, 'active', NULL, 'owner', ?, ?)`,
    ).bind(
      crypto.randomUUID(), created.operationId, created.payloadHash, created.organizationId, created.ownerUserId,
      created.actorUserId, created.memberId, now, now,
    ),
    database.prepare(
      `INSERT INTO audit_logs
         (id, organization_id, actor_user_id, action, target_type, target_id, result, created_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, 'success', ?)`,
    ).bind(
      crypto.randomUUID(), created.organizationId, created.actorUserId,
      created.audit.action, created.audit.targetType, created.audit.targetId, now,
    ),
  ];
}
