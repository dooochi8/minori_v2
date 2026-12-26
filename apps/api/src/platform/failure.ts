export function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : "unknown";
}

export function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "unknown";
}
