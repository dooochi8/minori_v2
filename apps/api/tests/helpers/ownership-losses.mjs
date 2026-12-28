export const ownershipLosses = (organizationId) => ({
  降格: "UPDATE member SET role = 'admin' WHERE user_id = ?1",
  退園: "DELETE FROM member WHERE user_id = ?1",
  在籍の停止: "UPDATE membership_states SET status = 'suspended' WHERE user_id = ?1",
  ログアウト: "DELETE FROM session WHERE user_id = ?1",
  "Session の期限切れ": "UPDATE session SET expires_at = 1 WHERE user_id = ?1",
  "Session の無操作の期限切れ": "UPDATE session SET updated_at = 1 WHERE user_id = ?1",
  "Session の開始からの期限切れ": "UPDATE session SET created_at = 1 WHERE user_id = ?1",
  メール確認の取り消し: "UPDATE user SET email_verified = 0 WHERE id = ?1",
  所属の重複: "INSERT INTO member (id, organization_id, user_id, role, created_at) SELECT 'duplicate-' || id, organization_id, user_id, role, created_at FROM member WHERE user_id = ?1",
  アカウントの停止: "UPDATE user_account_states SET status = 'suspended' WHERE user_id = ?1",
  園の停止: `UPDATE organization_states SET status = 'suspended' WHERE organization_id = '${organizationId}' AND ?1 IS NOT NULL`,
});
