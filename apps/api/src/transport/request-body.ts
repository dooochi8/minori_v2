export type RequestBody =
  | { readonly kind: "absent" }
  | { readonly kind: "json"; readonly value: unknown };

const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true });

export async function readBoundedBody(request: Request, maxBytes: number): Promise<RequestBody> {
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new Error("AUTH_BODY_TOO_LARGE");
  }
  if (request.body === null) return { kind: "absent" };

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      receivedBytes += value.byteLength;
      if (receivedBytes > maxBytes) {
        void reader.cancel("AUTH_BODY_TOO_LARGE").catch(() => undefined);
        throw new Error("AUTH_BODY_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (receivedBytes === 0) return { kind: "absent" };

  const bytes = new Uint8Array(receivedBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const text = STRICT_UTF8.decode(bytes);
    return { kind: "json", value: JSON.parse(text) as unknown };
  } catch {
    throw new Error("AUTH_BODY_INVALID");
  }
}

export async function readBoundedJson(request: Request, maxBytes: number): Promise<unknown> {
  const body = await readBoundedBody(request, maxBytes);
  if (body.kind === "absent") throw new Error(request.body === null ? "AUTH_BODY_INVALID" : "AUTH_BODY_EMPTY");
  return body.value;
}

const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/u;

export function hasIdempotencyKeyShape(value: string | undefined): value is string {
  return IDEMPOTENCY_KEY_PATTERN.test(value ?? "");
}
