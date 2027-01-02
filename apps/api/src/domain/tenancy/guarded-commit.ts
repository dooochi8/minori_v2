import { prepareSql, sql, type SqlFragment } from "../retention/sql.js";

export function isAuthorizationGuardFailure(error: unknown): boolean {
  return error instanceof Error && error.message.includes("tenant_transaction_guards");
}

export function tenantGuardStatement(database: D1Database, guardId: string, condition: SqlFragment): D1PreparedStatement {
  return prepareSql(database, sql`INSERT INTO tenant_transaction_guards (id, assertion) SELECT ${guardId}, CASE WHEN ${condition} THEN 1 ELSE 0 END`);
}

export async function commitWhen<Row>(
  database: D1Database,
  condition: SqlFragment,
  writes: readonly D1PreparedStatement[],
): Promise<readonly D1Result<Row>[] | null> {
  const guardId = crypto.randomUUID();
  try {
    return await database.batch<Row>([
      tenantGuardStatement(database, guardId, condition),
      prepareSql(database, sql`DELETE FROM tenant_transaction_guards WHERE id = ${guardId}`),
      ...writes,
    ]);
  } catch (error) {
    if (isAuthorizationGuardFailure(error)) return null;
    throw error;
  }
}
