import { CORE6_IMAGE_OUTPUT, parseNurieOutput } from "@minori/contracts";

import type { AiRunImageResultInput } from "./persistence.js";
import type { AiRun } from "./run.js";

/** Writes an immutable private object. D1 publication belongs to finalizeDispatch. */
export async function storeGeneratedImage(input: {
  readonly bucket: R2Bucket;
  readonly run: AiRun;
  readonly output: string;
  readonly retentionExpiresAt: string;
}): Promise<AiRunImageResultInput> {
  const parsed = await parseNurieOutput(input.output);
  if (parsed.kind !== "image" || parsed.image.width !== CORE6_IMAGE_OUTPUT.width || parsed.image.height !== CORE6_IMAGE_OUTPUT.height) throw new Error("generated_image_invalid");
  const image = parsed.image;
  const fileId = `generated:${input.run.id}`;
  const objectKey = `private/${encodeURIComponent(input.run.organizationId)}/${encodeURIComponent(input.run.userId)}/${fileId}.png`;
  const bytes = Uint8Array.from(atob(image.pngBase64), (value) => value.charCodeAt(0));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const sha256 = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("");
  let stored: R2Object | null;
  try {
    stored = await input.bucket.put(objectKey, bytes, {
      onlyIf: { etagDoesNotMatch: "*" },
      httpMetadata: { contentType: "image/png", cacheControl: "no-store" },
    });
  } catch {
    stored = null;
  }
  if (stored === null) {
    // A lost acknowledgement is not a reason to overwrite or generate again.
    const recovered = await input.bucket.get(objectKey);
    if (recovered === null || !("body" in recovered) || recovered.size !== bytes.byteLength || recovered.httpMetadata?.contentType !== "image/png") throw new Error("generated_image_write_unknown");
    const reader = recovered.body.getReader();
    let offset = 0;
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        if (offset + chunk.value.byteLength > bytes.byteLength) throw new Error("generated_image_write_unknown");
        for (let i = 0; i < chunk.value.byteLength; i++) {
          if (chunk.value[i] !== bytes[offset + i]) throw new Error("generated_image_write_unknown");
        }
        offset += chunk.value.byteLength;
      }
    } finally {
      void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    if (offset !== bytes.byteLength) throw new Error("generated_image_write_unknown");
    stored = recovered;
  }
  if (stored === null || stored.size !== bytes.byteLength || !stored.etag || !stored.version) throw new Error("generated_image_write_unknown");
  return {
    kind: "image", reference: `artifact:${input.run.id}`, retentionExpiresAt: input.retentionExpiresAt,
    fileId, objectKey, objectVersion: stored.version, objectEtag: stored.etag, sha256,
    byteLength: image.byteLength, width: image.width, height: image.height,
  };
}
