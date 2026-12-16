export const TEXT_CONTENT_MAX_BYTES = 256 * 1024;

export function parseTextDraftJson(text: string): unknown {
  if (new TextEncoder().encode(text).byteLength > TEXT_CONTENT_MAX_BYTES) return null;
  try { return JSON.parse(text); } catch { return null; }
}
