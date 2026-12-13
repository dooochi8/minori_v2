import { CORE6_IMAGE_OUTPUT, encodeWhitePngBase64 } from "@minori/contracts";

import type { GeminiImageAdapterOptions } from "./gemini-image-adapter.js";

let syntheticImage: Promise<string> | undefined;

function whiteImage(): Promise<string> {
  syntheticImage ??= encodeWhitePngBase64(CORE6_IMAGE_OUTPUT.width, CORE6_IMAGE_OUTPUT.height).catch((error: unknown) => {
    syntheticImage = undefined;
    throw error;
  });
  return syntheticImage;
}

export const syntheticGeminiImageFetch: GeminiImageAdapterOptions["fetch"] = async (_url, init) => {
  if (init.signal?.aborted === true) throw new DOMException("aborted", "AbortError");
  return Response.json({
    responseId: `synthetic-image-${crypto.randomUUID()}`,
    candidates: [{
      finishReason: "STOP",
      content: { role: "model", parts: [{ inlineData: { mimeType: "image/png", data: await whiteImage() } }] },
    }],
  });
};
