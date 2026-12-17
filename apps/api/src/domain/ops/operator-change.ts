export interface OperatorChange<Refusal> {
  readonly operatorUserId: string;
  readonly guard: Readonly<{ conditionSql: string; bindings: readonly (string | number)[] }>;
  readonly writes: readonly D1PreparedStatement[];
  readonly explainRefusal: () => Promise<Refusal | null>;
}

export type OperatorChangeOutcome<Refusal> =
  | Readonly<{ kind: "applied" }>
  | Readonly<{ kind: "not_operator" }>
  | Refusal;

export async function isPlatformOperator(database: D1Database, userId: string): Promise<boolean> {
  return await database.prepare("SELECT 1 FROM platform_operators WHERE user_id = ?1").bind(userId).first() !== null;
}

export async function organizationExists(database: D1Database, organizationId: string): Promise<boolean> {
  return await database.prepare("SELECT 1 FROM organization WHERE id = ?1").bind(organizationId).first() !== null;
}

function guardStatement<Refusal>(database: D1Database, guardId: string, change: OperatorChange<Refusal>): D1PreparedStatement {
  const operatorParameter = `?${change.guard.bindings.length + 2}`;
  return database.prepare(
    `INSERT INTO tenant_transaction_guards (id, assertion)
     SELECT ?1, CASE WHEN EXISTS (SELECT 1 FROM platform_operators WHERE user_id = ${operatorParameter})
       AND ${change.guard.conditionSql} THEN 1 ELSE 0 END`,
  ).bind(guardId, ...change.guard.bindings, change.operatorUserId);
}

export async function runOperatorChange<Refusal>(
  database: D1Database,
  change: OperatorChange<Refusal>,
): Promise<OperatorChangeOutcome<Refusal>> {
  const guardId = crypto.randomUUID();
  try {
    await database.batch([
      guardStatement(database, guardId, change),
      database.prepare("DELETE FROM tenant_transaction_guards WHERE id = ?1").bind(guardId),
      ...change.writes,
    ]);
  } catch (error) {
    if (!await isPlatformOperator(database, change.operatorUserId)) return { kind: "not_operator" };
    const refusal = await change.explainRefusal();
    if (refusal === null) throw error;
    return refusal;
  }
  return { kind: "applied" };
}
