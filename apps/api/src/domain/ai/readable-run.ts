export function settledRun(alias: string): string {
  return `${alias}.status = 'succeeded' AND ${alias}.settlement_status IN ('settled', 'reconciliation_pending')`;
}
