import assert from "node:assert/strict";
import test from "node:test";

import {
  LAST_OWNER_REASON,
  OWNER_ONLY_REASON,
  activeOwnerCount,
  actorRole,
  memberControls,
  roleChangeConfirmation,
} from "../apps/client/app/invitations/member-controls.ts";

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

test("ownerは在籍中の他のメンバーをownerに昇格する選択肢を持つ", () => {
  assert.deepEqual(memberControls("owner", person("b", "member"), 1), {
    role: editable(["owner", "admin", "member"]),
    exit: { kind: "available" },
  });
  assert.deepEqual(memberControls("owner", person("c", "admin"), 1).role, editable(["owner", "admin", "member"]));
});

test("adminにはownerへの昇格の選択肢を出さず、ownerの行は理由つきで止める", () => {
  assert.deepEqual(memberControls("admin", person("b", "member"), 1).role, editable(["admin", "member"]));
  assert.deepEqual(memberControls("admin", person("self", "admin"), 1).role, editable(["admin", "member"]));
  assert.deepEqual(memberControls("admin", person("a", "owner"), 2), {
    role: locked(OWNER_ONLY_REASON),
    exit: locked(OWNER_ONLY_REASON),
  });
});

test("最後のownerは降格も退会もできず、理由を示す", () => {
  assert.deepEqual(memberControls("owner", person("a", "owner"), 1), {
    role: locked(LAST_OWNER_REASON),
    exit: locked(LAST_OWNER_REASON),
  });
});

test("ownerが2人以上なら、ownerは自分や他のownerを降格・退会できる", () => {
  assert.deepEqual(memberControls("owner", person("a", "owner"), 2), {
    role: editable(["owner", "admin", "member"]),
    exit: { kind: "available" },
  });
});

test("停止中の行、memberの閲覧者、一覧に自分がいない場合は何も送らない", () => {
  const none = { role: locked(null), exit: locked(null) };
  assert.deepEqual(memberControls("owner", person("b", "member", "suspended"), 1), none);
  assert.deepEqual(memberControls("member", person("b", "member"), 1), none);
  assert.deepEqual(memberControls(null, person("b", "member"), 1), none);
});

test("ownerの数と閲覧者のRoleは在籍中のメンバーだけから数える", () => {
  const members = [person("a", "owner"), person("b", "owner", "suspended"), person("c", "admin")];
  assert.equal(activeOwnerCount(members), 1);
  assert.equal(actorRole(members, "user-c"), "admin");
  assert.equal(actorRole(members, "user-b"), null);
  assert.equal(actorRole(members, "user-x"), null);
});

test("ownerへの昇格と自分の降格だけ確認ダイアログを出す", () => {
  const promote = roleChangeConfirmation(person("b", "member"), false, "owner");
  assert.equal(promote.kind, "confirm");
  assert.match(promote.message, /職員bさんをownerにしますか/u);
  assert.match(promote.message, /園の削除・保持期間の変更ができます/u);
  const demoteSelf = roleChangeConfirmation(person("a", "owner"), true, "admin");
  assert.equal(demoteSelf.kind, "confirm");
  assert.match(demoteSelf.message, /自分をadminに降格しますか/u);
  assert.deepEqual(roleChangeConfirmation(person("b", "member"), false, "admin"), { kind: "none" });
  assert.deepEqual(roleChangeConfirmation(person("c", "owner"), false, "member"), { kind: "none" });
});
