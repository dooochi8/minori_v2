export function userInitial(name: string): string {
  return Array.from(name.trim())[0] ?? "M";
}
