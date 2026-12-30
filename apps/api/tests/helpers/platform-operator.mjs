export function grantOperatorStatement(database, userId, now = Date.now()) {
  return database.prepare("INSERT INTO platform_operators (user_id, created_at_ms) VALUES (?, ?)").bind(userId, now);
}
