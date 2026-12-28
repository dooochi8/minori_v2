import assert from "node:assert/strict";
import test from "node:test";

import {
  TENANT_ACTION_ROLES,
  authorizeMembershipExit,
  authorizeRoleChange,
  authorizeTenantAccess,
} from "../apps/api/dist/domain/tenancy/policy.js";

const NOW = 1_800_000_000_000;

function context(overrides = {}) {
  return {
    nowEpochMs: NOW,
    identity: { userId: "user-a", emailVerified: true, status: "active" },
    session: {
      userId: "user-a",
      status: "active",
      expiresAtEpochMs: NOW + 60_000,
    },
    organization: { organizationId: "garden-a", status: "active" },
    membership: {
      userId: "user-a",
      organizationId: "garden-a",
      role: "member",
      status: "active",
    },
    ...overrides,
  };
}

function target(overrides = {}) {
  return {
    organizationId: "garden-a",
    state: "active",
    kind: "organization",
    ...overrides,
  };
}

function decision(action, options = {}) {
  return authorizeTenantAccess(
    options.context ?? context(),
    { action, target: options.target ?? target() },
  );
}

test("role table grants only the documented owner/admin/member capabilities", () => {
  assert.deepEqual(TENANT_ACTION_ROLES, {
    use_ai: ["owner", "admin", "member"],
    delete_organization: ["owner"],
    manage_billing: ["owner"],
    transfer_ownership: ["owner"],
    invite_member: ["owner", "admin"],
    manage_documents: ["owner", "admin"],
    read_private_content: ["owner", "admin", "member"],
    read_shared_content: ["owner", "admin", "member"],
    read_operational_metadata: ["owner", "admin"],
    export_own_history: ["owner", "admin", "member"],
    export_organization_management: ["owner"],
  });
});

test("exported role rules cannot be mutated at runtime", () => {
  assert.equal(Object.isFrozen(TENANT_ACTION_ROLES), true);
  assert.equal(Object.isFrozen(TENANT_ACTION_ROLES.invite_member), true);
  assert.throws(() => TENANT_ACTION_ROLES.invite_member.push("member"), TypeError);
  assert.throws(() => TENANT_ACTION_ROLES.use_ai.pop(), TypeError);
});

test("all roles may use AI in their active garden", () => {
  for (const role of ["owner", "admin", "member"]) {
    const actor = context({ membership: { ...context().membership, role } });
    assert.deepEqual(decision("use_ai", { context: actor }), { allowed: true });
  }
});

test("member cannot perform administrator or owner operations", () => {
  for (const action of [
    "delete_organization",
    "manage_billing",
    "transfer_ownership",
    "invite_member",
    "manage_documents",
    "read_operational_metadata",
  ]) {
    const actionTarget = action === "read_operational_metadata"
      ? target({ kind: "metadata" })
      : target();
    assert.deepEqual(decision(action, { target: actionTarget }), {
      allowed: false,
      reason: "role_insufficient",
    });
  }
});

test("admin may invite and manage documents but not owner-only operations", () => {
  const admin = context({ membership: { ...context().membership, role: "admin" } });
  assert.deepEqual(decision("invite_member", { context: admin }), { allowed: true });
  assert.deepEqual(decision("manage_documents", { context: admin }), { allowed: true });
  for (const action of ["delete_organization", "manage_billing", "transfer_ownership"]) {
    assert.deepEqual(decision(action, { context: admin }), {
      allowed: false,
      reason: "role_insufficient",
    });
  }
});

test("owner may perform owner-only operations", () => {
  const owner = context({ membership: { ...context().membership, role: "owner" } });
  for (const action of ["delete_organization", "manage_billing", "transfer_ownership"]) {
    assert.deepEqual(decision(action, { context: owner }), { allowed: true });
  }
});

test("different tenant target is rejected even if UI selected garden differs", () => {
  assert.deepEqual(
    decision("use_ai", { target: target({ organizationId: "garden-b" }) }),
    { allowed: false, reason: "tenant_mismatch" },
  );
});

test("membership for another tenant cannot authorize the selected organization", () => {
  const otherMembership = context({
    membership: { ...context().membership, organizationId: "garden-b" },
  });
  assert.deepEqual(decision("use_ai", { context: otherMembership }), {
    allowed: false,
    reason: "tenant_mismatch",
  });
});

test("unverified identity is rejected", () => {
  const unverified = context({ identity: { ...context().identity, emailVerified: false } });
  assert.deepEqual(decision("use_ai", { context: unverified }), {
    allowed: false,
    reason: "identity_not_verified",
  });
});

test("suspended and deleted identities are rejected", () => {
  for (const status of ["suspended", "deleted"]) {
    const inactive = context({ identity: { ...context().identity, status } });
    assert.deepEqual(decision("use_ai", { context: inactive }), {
      allowed: false,
      reason: "identity_inactive",
    });
  }
});

test("revoked and expired session states are rejected", () => {
  for (const status of ["revoked", "expired"]) {
    const inactive = context({ session: { ...context().session, status } });
    assert.deepEqual(decision("use_ai", { context: inactive }), {
      allowed: false,
      reason: "session_inactive",
    });
  }
});

test("session expiry boundary is exclusive", () => {
  const expired = context({ session: { ...context().session, expiresAtEpochMs: NOW } });
  assert.deepEqual(decision("use_ai", { context: expired }), {
    allowed: false,
    reason: "session_expired",
  });
});

test("session and membership must belong to the verified identity", () => {
  for (const mismatch of [
    context({ session: { ...context().session, userId: "user-b" } }),
    context({ membership: { ...context().membership, userId: "user-b" } }),
  ]) {
    assert.deepEqual(decision("use_ai", { context: mismatch }), {
      allowed: false,
      reason: "subject_mismatch",
    });
  }
});

test("suspended and deleted organizations are rejected", () => {
  for (const status of ["suspended", "deleted"]) {
    const inactive = context({ organization: { ...context().organization, status } });
    assert.deepEqual(decision("use_ai", { context: inactive }), {
      allowed: false,
      reason: "organization_inactive",
    });
  }
});

test("left and suspended membership loses access immediately", () => {
  for (const status of ["left", "suspended"]) {
    const inactive = context({ membership: { ...context().membership, status } });
    assert.deepEqual(decision("use_ai", { context: inactive }), {
      allowed: false,
      reason: "membership_inactive",
    });
  }
});

test("suspended and deleted targets are rejected", () => {
  for (const state of ["suspended", "deleted"]) {
    assert.deepEqual(decision("use_ai", { target: target({ state }) }), {
      allowed: false,
      reason: "target_inactive",
    });
  }
});

test("owner and admin cannot read another member's private content", () => {
  for (const role of ["owner", "admin"]) {
    const actor = context({ membership: { ...context().membership, role } });
    assert.deepEqual(
      decision("read_private_content", {
        context: actor,
        target: target({ kind: "private_content", ownerUserId: "user-b" }),
      }),
      { allowed: false, reason: "private_content_not_owned" },
    );
  }
});

test("every active role may read only its own private content", () => {
  for (const role of ["owner", "admin", "member"]) {
    const actor = context({ membership: { ...context().membership, role } });
    assert.deepEqual(
      decision("read_private_content", {
        context: actor,
        target: target({ kind: "private_content", ownerUserId: "user-a" }),
      }),
      { allowed: true },
    );
  }
});

test("administrator-only shared content excludes members", () => {
  const shared = target({ kind: "shared_content", visibility: "administrators" });
  assert.deepEqual(decision("read_shared_content", { target: shared }), {
    allowed: false,
    reason: "shared_visibility_insufficient",
  });
  for (const role of ["owner", "admin"]) {
    const actor = context({ membership: { ...context().membership, role } });
    assert.deepEqual(decision("read_shared_content", { context: actor, target: shared }), {
      allowed: true,
    });
  }
});

test("member author may read its own administrator-only shared snapshot", () => {
  assert.deepEqual(
    decision("read_shared_content", {
      target: target({
        kind: "shared_content",
        visibility: "administrators",
        ownerUserId: "user-a",
      }),
    }),
    { allowed: true },
  );
  assert.deepEqual(
    decision("read_shared_content", {
      target: target({
        kind: "shared_content",
        visibility: "administrators",
        ownerUserId: "user-b",
      }),
    }),
    { allowed: false, reason: "shared_visibility_insufficient" },
  );
});

test("garden-visible shared content is available to every active role", () => {
  const shared = target({ kind: "shared_content", visibility: "organization" });
  for (const role of ["owner", "admin", "member"]) {
    const actor = context({ membership: { ...context().membership, role } });
    assert.deepEqual(decision("read_shared_content", { context: actor, target: shared }), {
      allowed: true,
    });
  }
});

test("missing ownership, visibility and mismatched target kinds fail closed", () => {
  assert.deepEqual(
    decision("read_private_content", { target: target({ kind: "private_content" }) }),
    { allowed: false, reason: "invalid_input" },
  );
  assert.deepEqual(
    decision("read_shared_content", { target: target({ kind: "shared_content" }) }),
    { allowed: false, reason: "invalid_input" },
  );
  assert.deepEqual(decision("use_ai", { target: target({ kind: "metadata" }) }), {
    allowed: false,
    reason: "invalid_input",
  });
});

test("malformed timestamps and identifiers fail closed", () => {
  const malformedTime = context({ nowEpochMs: Number.NaN });
  const paddedId = context({ identity: { ...context().identity, userId: " user-a" } });
  for (const invalid of [malformedTime, paddedId]) {
    assert.deepEqual(decision("use_ai", { context: invalid }), {
      allowed: false,
      reason: "invalid_input",
    });
  }
});

test("missing objects and unknown role fail closed instead of throwing", () => {
  assert.deepEqual(authorizeTenantAccess(null, null), {
    allowed: false,
    reason: "invalid_input",
  });
  assert.deepEqual(
    decision("use_ai", {
      context: context({ membership: { ...context().membership, role: "superadmin" } }),
    }),
    { allowed: false, reason: "invalid_input" },
  );
});

test("non-boolean and missing email verification fail closed in every public policy", () => {
  for (const emailVerified of ["false", 1, {}, undefined]) {
    const invalidContext = context({
      identity: { userId: "user-a", status: "active", emailVerified },
    });
    assert.deepEqual(decision("use_ai", { context: invalidContext }), {
      allowed: false,
      reason: "invalid_input",
    });
    assert.deepEqual(authorizeRoleChange(roleChange({ context: invalidContext })), {
      allowed: false,
      reason: "invalid_input",
    });
    assert.deepEqual(
      authorizeMembershipExit({
        context: invalidContext,
        targetMembership: invalidContext.membership,
        activeOwnerCount: 1,
      }),
      { allowed: false, reason: "invalid_input" },
    );
  }
});

test("non-string actions do not pass property-key coercion", () => {
  for (const action of [["use_ai"], { toString: () => "use_ai" }]) {
    assert.deepEqual(authorizeTenantAccess(context(), { action, target: target() }), {
      allowed: false,
      reason: "invalid_input",
    });
  }
});

function roleChange(overrides = {}) {
  return {
    context: context({ membership: { ...context().membership, role: "owner" } }),
    targetMembership: {
      userId: "user-b",
      organizationId: "garden-a",
      role: "member",
      status: "active",
    },
    nextRole: "admin",
    activeOwnerCount: 1,
    ...overrides,
  };
}

test("admin cannot promote itself to owner", () => {
  const adminContext = context({ membership: { ...context().membership, role: "admin" } });
  assert.deepEqual(
    authorizeRoleChange(roleChange({
      context: adminContext,
      targetMembership: adminContext.membership,
      nextRole: "owner",
    })),
    { allowed: false, reason: "self_owner_promotion" },
  );
});

test("admin cannot grant, alter or remove owner role", () => {
  const adminContext = context({ membership: { ...context().membership, role: "admin" } });
  const cases = [
    roleChange({ context: adminContext, nextRole: "owner" }),
    roleChange({
      context: adminContext,
      targetMembership: { ...roleChange().targetMembership, role: "owner" },
      nextRole: "member",
    }),
  ];
  for (const request of cases) {
    assert.deepEqual(authorizeRoleChange(request), {
      allowed: false,
      reason: "owner_change_forbidden",
    });
  }
});

test("member cannot change roles", () => {
  assert.deepEqual(authorizeRoleChange(roleChange({ context: context() })), {
    allowed: false,
    reason: "role_insufficient",
  });
});

test("last owner cannot be demoted", () => {
  assert.deepEqual(
    authorizeRoleChange(roleChange({
      targetMembership: { ...roleChange().context.membership },
      nextRole: "admin",
      activeOwnerCount: 1,
    })),
    { allowed: false, reason: "last_owner_protected" },
  );
});

test("owner may change roles when another active owner remains", () => {
  assert.deepEqual(
    authorizeRoleChange(roleChange({
      targetMembership: { ...roleChange().context.membership },
      nextRole: "admin",
      activeOwnerCount: 2,
    })),
    { allowed: true },
  );
});

test("last owner cannot leave or be removed", () => {
  const ownerContext = roleChange().context;
  for (const targetMembership of [
    ownerContext.membership,
    { ...ownerContext.membership, userId: "user-b" },
  ]) {
    assert.deepEqual(
      authorizeMembershipExit({
        context: ownerContext,
        targetMembership,
        activeOwnerCount: 1,
      }),
      { allowed: false, reason: "last_owner_protected" },
    );
  }
});

test("member may leave itself but cannot remove another member", () => {
  const memberContext = context();
  assert.deepEqual(
    authorizeMembershipExit({
      context: memberContext,
      targetMembership: memberContext.membership,
      activeOwnerCount: 1,
    }),
    { allowed: true },
  );
  assert.deepEqual(
    authorizeMembershipExit({
      context: memberContext,
      targetMembership: { ...memberContext.membership, userId: "user-b" },
      activeOwnerCount: 1,
    }),
    { allowed: false, reason: "role_insufficient" },
  );
});

test("admin cannot remove an owner", () => {
  const adminContext = context({ membership: { ...context().membership, role: "admin" } });
  assert.deepEqual(
    authorizeMembershipExit({
      context: adminContext,
      targetMembership: { ...adminContext.membership, userId: "user-b", role: "owner" },
      activeOwnerCount: 2,
    }),
    { allowed: false, reason: "owner_change_forbidden" },
  );
});

test("role and exit preconditions reject cross-tenant targets and stale memberships", () => {
  const crossTenant = { ...roleChange().targetMembership, organizationId: "garden-b" };
  assert.deepEqual(authorizeRoleChange(roleChange({ targetMembership: crossTenant })), {
    allowed: false,
    reason: "tenant_mismatch",
  });
  assert.deepEqual(
    authorizeMembershipExit({
      context: roleChange().context,
      targetMembership: { ...roleChange().targetMembership, status: "left" },
      activeOwnerCount: 1,
    }),
    { allowed: false, reason: "membership_inactive" },
  );
});

test("same membership cannot replace the current owner role to bypass owner protection", () => {
  const ownerContext = roleChange().context;
  const contradictorySelf = { ...ownerContext.membership, role: "member" };

  assert.deepEqual(
    authorizeRoleChange(roleChange({
      context: ownerContext,
      targetMembership: contradictorySelf,
      nextRole: "admin",
      activeOwnerCount: 1,
    })),
    { allowed: false, reason: "invalid_input" },
  );
  assert.deepEqual(
    authorizeMembershipExit({
      context: ownerContext,
      targetMembership: contradictorySelf,
      activeOwnerCount: 1,
    }),
    { allowed: false, reason: "invalid_input" },
  );
});

test("owner counts must be positive safe integers", () => {
  for (const activeOwnerCount of [0, -1, 1.5, Number.NaN]) {
    assert.deepEqual(authorizeRoleChange(roleChange({ activeOwnerCount })), {
      allowed: false,
      reason: "invalid_input",
    });
  }
});

test("missing role-change and membership-exit inputs fail closed", () => {
  assert.deepEqual(authorizeRoleChange(null), { allowed: false, reason: "invalid_input" });
  assert.deepEqual(authorizeMembershipExit(null), {
    allowed: false,
    reason: "invalid_input",
  });
});

test("配列の context・依頼・対象 Membership は invalid_input で拒否する", () => {
  const invalidInput = { allowed: false, reason: "invalid_input" };
  for (const key of ["identity", "session", "organization", "membership"]) {
    assert.deepEqual(decision("use_ai", { context: context({ [key]: [] }) }), invalidInput);
  }
  assert.deepEqual(decision("use_ai", { context: [] }), invalidInput);
  assert.deepEqual(decision("use_ai", { target: [] }), invalidInput);
  assert.deepEqual(authorizeTenantAccess(context(), []), invalidInput);

  assert.deepEqual(authorizeRoleChange([]), invalidInput);
  assert.deepEqual(authorizeRoleChange(roleChange({ context: [] })), invalidInput);
  assert.deepEqual(authorizeRoleChange(roleChange({ targetMembership: [] })), invalidInput);
  assert.deepEqual(authorizeMembershipExit([]), invalidInput);
  assert.deepEqual(authorizeMembershipExit(roleChange({ context: [] })), invalidInput);
  assert.deepEqual(authorizeMembershipExit(roleChange({ targetMembership: [] })), invalidInput);
});

const INVALID_INPUT = { allowed: false, reason: "invalid_input" };
const ALLOWED = { allowed: true };

function membershipExit(overrides = {}) {
  const { context: actor, targetMembership } = roleChange();
  return { context: actor, targetMembership, activeOwnerCount: 1, ...overrides };
}

function adminContext() {
  return context({ membership: { ...context().membership, role: "admin" } });
}

test("別の園の所属で、選んだ園のロール変更と退出を行えない", () => {
  const otherGarden = context({
    membership: { ...context().membership, organizationId: "garden-b", role: "owner" },
  });
  const mismatch = { allowed: false, reason: "tenant_mismatch" };
  assert.deepEqual(authorizeRoleChange(roleChange({ context: otherGarden })), mismatch);
  assert.deepEqual(authorizeMembershipExit(membershipExit({ context: otherGarden })), mismatch);
});

test("知らない状態と空の ID は、停止や不一致ではなく invalid_input で拒否する", () => {
  for (const [part, field] of [
    ["identity", "status"],
    ["session", "status"],
    ["organization", "status"],
    ["membership", "status"],
    ["identity", "userId"],
    ["session", "userId"],
    ["organization", "organizationId"],
    ["membership", "userId"],
    ["membership", "organizationId"],
  ]) {
    const value = field === "status" ? "archived" : "";
    const invalid = context({ [part]: { ...context()[part], [field]: value } });
    assert.deepEqual(decision("use_ai", { context: invalid }), INVALID_INPUT, `${part}.${field}`);
  }
});

test("現在時刻は 0 を受け付け、負の値を拒否する", () => {
  assert.deepEqual(decision("use_ai", { context: context({ nowEpochMs: 0 }) }), ALLOWED);
  assert.deepEqual(decision("use_ai", { context: context({ nowEpochMs: -1 }) }), INVALID_INPUT);
});

test("依頼か対象が欠けていたら、例外にせず invalid_input で拒否する", () => {
  assert.deepEqual(authorizeTenantAccess(context(), null), INVALID_INPUT);
  assert.deepEqual(authorizeTenantAccess(context(), { action: "use_ai" }), INVALID_INPUT);
  assert.deepEqual(authorizeRoleChange(roleChange({ targetMembership: null })), INVALID_INPUT);
  assert.deepEqual(authorizeMembershipExit(membershipExit({ targetMembership: null })), INVALID_INPUT);
});

test("対象の所属は、どの項目が1つ壊れていても invalid_input で拒否する", () => {
  for (const broken of [
    { userId: "" },
    { organizationId: "" },
    { role: "superadmin" },
    { status: "archived" },
  ]) {
    const targetMembership = { ...roleChange().targetMembership, ...broken };
    const field = Object.keys(broken).join();
    assert.deepEqual(authorizeRoleChange(roleChange({ targetMembership })), INVALID_INPUT, field);
    assert.deepEqual(authorizeMembershipExit(membershipExit({ targetMembership })), INVALID_INPUT, field);
  }
});

test("退出でも owner の人数は1以上の安全な整数だけを受け付ける", () => {
  for (const activeOwnerCount of [0, -1, 1.5, Number.NaN]) {
    assert.deepEqual(authorizeMembershipExit(membershipExit({ activeOwnerCount })), INVALID_INPUT);
  }
});

test("owner が1人だけでも、member の昇格・退出と owner のままの指定は通る", () => {
  const owner = roleChange().context.membership;
  assert.deepEqual(authorizeRoleChange(roleChange()), ALLOWED);
  assert.deepEqual(authorizeRoleChange(roleChange({ nextRole: "owner" })), ALLOWED);
  assert.deepEqual(
    authorizeRoleChange(roleChange({ targetMembership: owner, nextRole: "owner" })),
    ALLOWED,
  );
  assert.deepEqual(authorizeMembershipExit(membershipExit()), ALLOWED);
});

test("owner が2人以上いれば、owner は自分も別の owner も退出させられる", () => {
  const owner = roleChange().context.membership;
  for (const targetMembership of [owner, { ...owner, userId: "user-b" }]) {
    assert.deepEqual(
      authorizeMembershipExit(membershipExit({ targetMembership, activeOwnerCount: 2 })),
      ALLOWED,
    );
  }
});

test("admin は owner 以外のロール変更と退出、自分の降格と退出ができる", () => {
  const actor = adminContext();
  const { targetMembership } = roleChange();
  assert.deepEqual(authorizeRoleChange(roleChange({ context: actor, targetMembership })), ALLOWED);
  assert.deepEqual(
    authorizeRoleChange(
      roleChange({ context: actor, targetMembership: actor.membership, nextRole: "member" }),
    ),
    ALLOWED,
  );
  for (const target of [targetMembership, actor.membership]) {
    assert.deepEqual(
      authorizeMembershipExit(membershipExit({ context: actor, targetMembership: target })),
      ALLOWED,
    );
  }
});
