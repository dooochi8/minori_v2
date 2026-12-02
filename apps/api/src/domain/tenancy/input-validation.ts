const encoder = new TextEncoder();

export const EMAIL_MAX_LENGTH = 254;

export function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code <= 31 || code === 127) return true;
  }
  return false;
}

export function normalizeEmail(value: unknown): string | null {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > EMAIL_MAX_LENGTH ||
    value.trim() !== value ||
    /\s/u.test(value) ||
    !/^[^@]+@[^@]+\.[^@]+$/u.test(value)
  ) return null;
  return value.toLowerCase();
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function sha256(value: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))));
}

export async function fingerprint(parts: readonly string[]): Promise<string> {
  return sha256(JSON.stringify(parts));
}
