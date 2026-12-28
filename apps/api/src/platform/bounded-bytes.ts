import { scheduleAfter } from "./scheduler.js";

export interface BodyReadLimits {
  readonly maxBytes: number;
  readonly timeoutMs?: number;
}

export async function readBoundedBytes(stream: ReadableStream<Uint8Array>, { maxBytes, timeoutMs }: BodyReadLimits): Promise<Uint8Array | null> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;
  let expired = false;
  const cancelDeadline = timeoutMs === undefined ? undefined : scheduleAfter(timeoutMs, () => {
    expired = true;
    void reader.cancel("BODY_READ_TIMEOUT").catch(() => undefined);
  });
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      receivedBytes += value.byteLength;
      if (receivedBytes > maxBytes) {
        void reader.cancel("BODY_TOO_LARGE").catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } catch (error) {
    if (!expired) throw error;
  } finally {
    cancelDeadline?.();
    reader.releaseLock();
  }
  if (expired) return null;
  const bytes = new Uint8Array(receivedBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function readBoundedResponseJson(response: Response, limits: BodyReadLimits): Promise<unknown> {
  if (response.body === null) return null;
  const bytes = await readBoundedBytes(response.body, limits);
  return bytes === null ? null : JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
}
