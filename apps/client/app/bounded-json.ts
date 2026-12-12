export async function readBoundedJson(
  response: Response,
  limits: {
    readonly maxBytes: number;
    readonly tooLargeError: string;
    readonly missingBodyError: string;
  },
): Promise<unknown> {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > limits.maxBytes) {
    await response.body?.cancel(limits.tooLargeError).catch(() => undefined);
    throw new Error(limits.tooLargeError);
  }
  if (!response.body) throw new Error(limits.missingBodyError);

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      receivedBytes += value.byteLength;
      if (receivedBytes > limits.maxBytes) {
        await reader.cancel(limits.tooLargeError).catch(() => undefined);
        throw new Error(limits.tooLargeError);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(receivedBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const parsed: unknown = JSON.parse(text);
  return parsed;
}
