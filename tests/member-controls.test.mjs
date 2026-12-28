import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { authorizeMembershipExit, authorizeRoleChange } from "../apps/api/src/domain/tenancy/policy.ts";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
const {
  LAST_OWNER_REASON,
  OWNER_ONLY_REASON,
  SELF_EXIT_REASON,
  activeOwnerCount,
  lockReasons,
  memberControls,
  roleChangeConfirmation,
  exitConfirmation,
  viewerRole,
} = await import("../apps/client/dist/types/app/invitations/member-controls.js");

const ROLES = ["owner", "admin", "member"];

const person = (id, role, status = "active") => ({
  membershipId: `membership-${id}`,
  userId: `user-${id}`,
  name: `職員${id}`,
  email: `${id}@example.test`,
  role,
  status,
});

const editable = (options) => ({ kind: "editable", options });
const locked = (reason) => ({ kind: "locked", reason });
const controls = (viewer, target, ownerCount, isSelf = false) => memberControls({ viewer, isSelf, target, ownerCount });

test("ownerは在籍中の他のメンバーをownerに昇格する選択肢を持つ", () => {
  assert.deepEqual(controls("owner", person("b", "member"), 1), {
    role: editable(["owner", "admin", "member"]),
    exit: { kind: "available" },
  });
  assert.deepEqual(controls("owner", person("c", "admin"), 1).role, editable(["owner", "admin", "member"]));
});

test("adminにはownerへの昇格の選択肢を出さず、ownerの行は理由つきで止める", () => {
  assert.deepEqual(controls("admin", person("b", "member"), 1).role, editable(["admin", "member"]));
  assert.deepEqual(controls("admin", person("self", "admin"), 1, true).role, editable(["admin", "member"]));
  assert.deepEqual(controls("admin", person("a", "owner"), 2), {
    role: locked(OWNER_ONLY_REASON),
    exit: locked(OWNER_ONLY_REASON),
  });
});

test("最後のownerは降格も退会もできず、理由を示す", () => {
  const last = controls("owner", person("a", "owner"), 1, true);
  assert.deepEqual(last, { role: locked(LAST_OWNER_REASON), exit: locked(LAST_OWNER_REASON) });
  assert.deepEqual(lockReasons(last), [LAST_OWNER_REASON]);
});

test("ownerが2人以上なら、ownerは自分を降格でき、他のownerを降格・退会させられる", () => {
  const self = controls("owner", person("a", "owner"), 2, true);
  assert.deepEqual(self, { role: editable(["owner", "admin", "member"]), exit: locked(SELF_EXIT_REASON) });
  assert.deepEqual(lockReasons(self), [SELF_EXIT_REASON]);
  assert.deepEqual(controls("owner", person("b", "owner"), 2), {
    role: editable(["owner", "admin", "member"]),
    exit: { kind: "available" },
  });
});

test("停止中の行、memberの閲覧者、一覧に自分がいない場合は何も送らない", () => {
  const none = { role: locked(null), exit: locked(null) };
  assert.deepEqual(controls("owner", person("b", "member", "suspended"), 1), none);
  assert.deepEqual(controls("member", person("b", "member"), 1), none);
  assert.deepEqual(controls(null, person("b", "member"), 1), none);
  assert.deepEqual(lockReasons(none), []);
});

test("ownerの数と閲覧者のRoleは在籍中のメンバーだけから数える", () => {
  const members = [person("a", "owner"), person("b", "owner", "suspended"), person("c", "admin")];
  assert.equal(activeOwnerCount(members), 1);
  assert.equal(viewerRole(members, "user-c"), "admin");
  assert.equal(viewerRole(members, "user-b"), null);
  assert.equal(viewerRole(members, "user-x"), null);
});

test("ownerへの昇格と、ownerの降格、管理権限を失う自分の降格だけ確認ダイアログを出す", () => {
  const promote = roleChangeConfirmation(person("b", "member"), "other", "owner");
  assert.equal(promote.kind, "confirm");
  assert.match(promote.message, /職員bさんを園長（管理者）にしますか/u);
  assert.match(promote.message, /園の削除・保持期間の変更ができます/u);
  const demoteOwner = roleChangeConfirmation(person("a", "owner"), "self", "admin");
  assert.equal(demoteOwner.kind, "confirm");
  assert.match(demoteOwner.message, /自分を副管理者に降格しますか.*個人の契約のAPIキーを園に登録していれば、降格の前に、ブラウザでminoriを開き、設定の画面で差し替えてください。/u);
  const demoteAdmin = roleChangeConfirmation(person("a", "admin"), "self", "member");
  assert.equal(demoteAdmin.kind, "confirm");
  assert.match(demoteAdmin.message, /園の管理画面を使えなくなります/u);
  assert.match(demoteAdmin.message, /自分を職員に降格しますか/u);
  assert.deepEqual(roleChangeConfirmation(person("b", "member"), "other", "admin"), { kind: "none" });
  assert.deepEqual(roleChangeConfirmation(person("c", "owner"), "other", "member"), {
    kind: "confirm", message: "職員cさんを職員に降格しますか？職員cさんが個人の契約のAPIキーを園に登録していれば、ブラウザでminoriを開き、設定の画面で差し替えてください。",
  });
});

test("退会の確認では、ownerのときだけ個人の契約のAPIキーの差し替えを促す", () => {
  assert.equal(exitConfirmation(person("c", "owner")), "職員cさんを園から退会させますか？職員cさんが個人の契約のAPIキーを園に登録していれば、ブラウザでminoriを開き、設定の画面で差し替えてください。");
  for (const role of ["admin", "member"]) assert.equal(exitConfirmation(person("b", role)), "職員bさんを園から退会させますか？");
});

function authorizationContext(viewer) {
  return {
    nowEpochMs: 1_000,
    identity: { userId: "user-viewer", emailVerified: true, status: "active" },
    session: { userId: "user-viewer", status: "active", expiresAtEpochMs: 2_000 },
    organization: { organizationId: "garden-a", status: "active" },
    membership: { userId: "user-viewer", organizationId: "garden-a", role: viewer, status: "active" },
  };
}

function combinations() {
  const cases = [];
  for (const viewer of ROLES) {
    for (const isSelf of [true, false]) {
      for (const targetRole of isSelf ? [viewer] : ROLES) {
        const knownOwners = new Set([viewer === "owner" ? "viewer" : null, targetRole === "owner" ? (isSelf ? "viewer" : "target") : null].filter(Boolean)).size;
        for (const extraOwners of [0, 1, 2]) {
          const ownerCount = knownOwners + extraOwners;
          if (ownerCount < 1) continue;
          cases.push({ viewer, isSelf, targetRole, ownerCount });
        }
      }
    }
  }
  return cases;
}

test("画面で送れるRole変更と退会は、サーバーの判定が許可するものに限られる", () => {
  for (const { viewer, isSelf, targetRole, ownerCount } of combinations()) {
    const target = { ...person(isSelf ? "viewer" : "target", targetRole), userId: isSelf ? "user-viewer" : "user-target" };
    const result = controls(viewer, target, ownerCount, isSelf);
    const targetMembership = { userId: target.userId, organizationId: "garden-a", role: targetRole, status: "active" };
    const label = JSON.stringify({ viewer, isSelf, targetRole, ownerCount });
    for (const nextRole of ROLES.filter((role) => role !== targetRole)) {
      const offered = result.role.kind === "editable" && result.role.options.includes(nextRole);
      const allowed = authorizeRoleChange({ context: authorizationContext(viewer), targetMembership, nextRole, activeOwnerCount: ownerCount }).allowed;
      assert.equal(offered, allowed, `Role変更 ${label} → ${nextRole}`);
    }
    const exitAllowed = authorizeMembershipExit({ context: authorizationContext(viewer), targetMembership, activeOwnerCount: ownerCount }).allowed;
    if (isSelf) {
      assert.equal(result.exit.kind, "locked", `自分の退会は画面から送らない ${label}`);
    } else {
      assert.equal(result.exit.kind === "available", exitAllowed, `退会 ${label}`);
    }
  }
});
