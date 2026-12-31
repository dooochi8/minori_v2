import { isRecord } from "@minori/contracts";

export const TENANT_ROLES = Object.freeze(["owner", "admin", "member"] as const);

export type TenantRole = (typeof TENANT_ROLES)[number];

export const TENANT_ACTION_ROLES = {
  use_ai: TENANT_ROLES,
  delete_organization: Object.freeze(["owner"] as const),
  manage_billing: Object.freeze(["owner"] as const),
  transfer_ownership: Object.freeze(["owner"] as const),
  invite_member: Object.freeze(["owner", "admin"] as const),
  manage_documents: Object.freeze(["owner", "admin"] as const),
  read_private_content: TENANT_ROLES,
  read_shared_content: TENANT_ROLES,
  read_operational_metadata: Object.freeze(["owner", "admin"] as const),
  export_own_history: TENANT_ROLES,
  export_organization_management: Object.freeze(["owner"] as const),
  grant_support_view_of_organization: Object.freeze(["owner", "admin"] as const),
} as const satisfies Record<string, readonly TenantRole[]>;

Object.freeze(TENANT_ACTION_ROLES);

export type TenantAction = keyof typeof TENANT_ACTION_ROLES;

export type DenialReason =
  | "invalid_input"
  | "identity_not_verified"
  | "identity_inactive"
  | "session_inactive"
  | "session_expired"
  | "subject_mismatch"
  | "organization_inactive"
  | "membership_inactive"
  | "tenant_mismatch"
  | "target_inactive"
  | "role_insufficient"
  | "private_content_not_owned"
  | "shared_visibility_insufficient"
  | "self_owner_promotion"
  | "owner_change_forbidden"
  | "last_owner_protected";

export type AuthorizationDecision =
  | Readonly<{ allowed: true }>
  | Readonly<{ allowed: false; reason: DenialReason }>;

export interface VerifiedIdentity {
  readonly userId: string;
  readonly emailVerified: boolean;
  readonly status: "active" | "suspended" | "deleted";
}

export interface ActiveSession {
  readonly userId: string;
  readonly status: "active" | "revoked" | "expired";
  readonly expiresAtEpochMs: number;
}

export interface OrganizationState {
  readonly organizationId: string;
  readonly status: "active" | "suspended" | "deleted";
}

export interface MembershipState {
  readonly userId: string;
  readonly organizationId: string;
  readonly role: TenantRole;
  readonly status: "active" | "left" | "suspended";
}

export interface AuthorizationContext {
  readonly nowEpochMs: number;
  readonly identity: VerifiedIdentity;
  readonly session: ActiveSession;
  readonly organization: OrganizationState;
  readonly membership: MembershipState;
}

export interface AccessTarget {
  readonly organizationId: string;
  readonly state: "active" | "suspended" | "deleted";
  readonly kind: "organization" | "private_content" | "shared_content" | "metadata";
  readonly ownerUserId?: string;
  readonly visibility?: "organization" | "administrators";
}

export interface TenantAccessRequest {
  readonly action: TenantAction;
  readonly target: AccessTarget;
}

const ALLOW = Object.freeze({ allowed: true }) satisfies AuthorizationDecision;

function deny(reason: DenialReason): AuthorizationDecision {
  return Object.freeze({ allowed: false, reason });
}

function isIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.trim() === value;
}

function isTenantRole(value: unknown): value is TenantRole {
  return TENANT_ROLES.some((role) => role === value);
}

function isIdentityStatus(value: unknown): value is VerifiedIdentity["status"] {
  return value === "active" || value === "suspended" || value === "deleted";
}

function isSessionStatus(value: unknown): value is ActiveSession["status"] {
  return value === "active" || value === "revoked" || value === "expired";
}

function isOrganizationStatus(value: unknown): value is OrganizationState["status"] {
  return value === "active" || value === "suspended" || value === "deleted";
}

function isMembershipStatus(value: unknown): value is MembershipState["status"] {
  return value === "active" || value === "left" || value === "suspended";
}

function expectedTargetKind(action: TenantAction): AccessTarget["kind"] {
  if (action === "read_private_content") return "private_content";
  if (action === "read_shared_content") return "shared_content";
  if (action === "read_operational_metadata") return "metadata";
  return "organization";
}

function validateContext(context: AuthorizationContext): AuthorizationDecision {
  if (
    !isRecord(context) ||
    !isRecord(context.identity) ||
    !isRecord(context.session) ||
    !isRecord(context.organization) ||
    !isRecord(context.membership)
  ) {
    return deny("invalid_input");
  }
  const { identity, membership, organization, session } = context;

  if (
    !Number.isSafeInteger(context.nowEpochMs) ||
    context.nowEpochMs < 0 ||
    !Number.isSafeInteger(session.expiresAtEpochMs) ||
    !isIdentifier(identity.userId) ||
    typeof identity.emailVerified !== "boolean" ||
    !isIdentityStatus(identity.status) ||
    !isIdentifier(session.userId) ||
    !isSessionStatus(session.status) ||
    !isIdentifier(organization.organizationId) ||
    !isOrganizationStatus(organization.status) ||
    !isIdentifier(membership.userId) ||
    !isIdentifier(membership.organizationId) ||
    !isTenantRole(membership.role) ||
    !isMembershipStatus(membership.status)
  ) {
    return deny("invalid_input");
  }

  if (!identity.emailVerified) return deny("identity_not_verified");
  if (identity.status !== "active") return deny("identity_inactive");
  if (session.status !== "active") return deny("session_inactive");
  if (session.expiresAtEpochMs <= context.nowEpochMs) return deny("session_expired");
  if (session.userId !== identity.userId || membership.userId !== identity.userId) {
    return deny("subject_mismatch");
  }
  if (organization.status !== "active") return deny("organization_inactive");
  if (membership.status !== "active") return deny("membership_inactive");
  if (membership.organizationId !== organization.organizationId) {
    return deny("tenant_mismatch");
  }

  return ALLOW;
}

export function authorizeTenantAccess(
  context: AuthorizationContext,
  request: TenantAccessRequest,
): AuthorizationDecision {
  const contextDecision = validateContext(context);
  if (!contextDecision.allowed) return contextDecision;

  if (!isRecord(request) || !isRecord(request.target)) return deny("invalid_input");

  const { target } = request;
  if (
    typeof request.action !== "string" ||
    !Object.hasOwn(TENANT_ACTION_ROLES, request.action) ||
    !isIdentifier(target.organizationId) ||
    target.kind !== expectedTargetKind(request.action)
  ) {
    return deny("invalid_input");
  }
  if (
    target.organizationId !== context.organization.organizationId ||
    target.organizationId !== context.membership.organizationId
  ) {
    return deny("tenant_mismatch");
  }
  if (target.state !== "active") return deny("target_inactive");

  const allowedRoles: readonly TenantRole[] = TENANT_ACTION_ROLES[request.action];
  if (!allowedRoles.includes(context.membership.role)) return deny("role_insufficient");

  if (request.action === "read_private_content") {
    if (!isIdentifier(target.ownerUserId)) return deny("invalid_input");
    if (target.ownerUserId !== context.identity.userId) {
      return deny("private_content_not_owned");
    }
  }

  if (request.action === "read_shared_content") {
    if (target.visibility === "organization") return ALLOW;
    if (target.visibility !== "administrators") return deny("invalid_input");
    if (context.membership.role === "member") {
      if (isIdentifier(target.ownerUserId) && target.ownerUserId === context.identity.userId) {
        return ALLOW;
      }
      return deny("shared_visibility_insufficient");
    }
  }

  return ALLOW;
}

export interface RoleChangeRequest {
  readonly context: AuthorizationContext;
  readonly targetMembership: MembershipState;
  readonly nextRole: TenantRole;
  readonly activeOwnerCount: number;
}

function validateTargetMembership(
  context: AuthorizationContext,
  targetMembership: MembershipState,
): AuthorizationDecision {
  if (
    !isIdentifier(targetMembership.userId) ||
    !isIdentifier(targetMembership.organizationId) ||
    !isTenantRole(targetMembership.role) ||
    !isMembershipStatus(targetMembership.status)
  ) {
    return deny("invalid_input");
  }
  if (targetMembership.organizationId !== context.organization.organizationId) {
    return deny("tenant_mismatch");
  }
  if (targetMembership.status !== "active") return deny("membership_inactive");
  if (
    targetMembership.userId === context.membership.userId &&
    targetMembership.role !== context.membership.role
  ) {
    return deny("invalid_input");
  }
  return ALLOW;
}

export function authorizeRoleChange(request: RoleChangeRequest): AuthorizationDecision {
  if (!isRecord(request) || !isRecord(request.context)) return deny("invalid_input");
  const contextDecision = validateContext(request.context);
  if (!contextDecision.allowed) return contextDecision;
  if (!isRecord(request.targetMembership)) return deny("invalid_input");
  const targetDecision = validateTargetMembership(request.context, request.targetMembership);
  if (!targetDecision.allowed) return targetDecision;
  if (!isTenantRole(request.nextRole) || !Number.isSafeInteger(request.activeOwnerCount)) {
    return deny("invalid_input");
  }
  if (request.activeOwnerCount < 1) return deny("invalid_input");

  const actor = request.context.membership;
  const target = request.targetMembership;

  if (
    actor.userId === target.userId &&
    actor.role !== "owner" &&
    request.nextRole === "owner"
  ) {
    return deny("self_owner_promotion");
  }

  if (actor.role === "member") return deny("role_insufficient");
  if (
    actor.role === "admin" &&
    (target.role === "owner" || request.nextRole === "owner")
  ) {
    return deny("owner_change_forbidden");
  }
  if (
    target.role === "owner" &&
    request.nextRole !== "owner" &&
    request.activeOwnerCount <= 1
  ) {
    return deny("last_owner_protected");
  }

  return ALLOW;
}

export interface MembershipExitRequest {
  readonly context: AuthorizationContext;
  readonly targetMembership: MembershipState;
  readonly activeOwnerCount: number;
}

export function authorizeMembershipExit(
  request: MembershipExitRequest,
): AuthorizationDecision {
  if (!isRecord(request) || !isRecord(request.context)) return deny("invalid_input");
  const contextDecision = validateContext(request.context);
  if (!contextDecision.allowed) return contextDecision;
  if (!isRecord(request.targetMembership)) return deny("invalid_input");
  const targetDecision = validateTargetMembership(request.context, request.targetMembership);
  if (!targetDecision.allowed) return targetDecision;
  if (!Number.isSafeInteger(request.activeOwnerCount) || request.activeOwnerCount < 1) {
    return deny("invalid_input");
  }

  const actor = request.context.membership;
  const target = request.targetMembership;
  if (actor.userId !== target.userId && actor.role === "member") {
    return deny("role_insufficient");
  }
  if (actor.userId !== target.userId && actor.role === "admin" && target.role === "owner") {
    return deny("owner_change_forbidden");
  }
  if (target.role === "owner" && request.activeOwnerCount <= 1) {
    return deny("last_owner_protected");
  }

  return ALLOW;
}
