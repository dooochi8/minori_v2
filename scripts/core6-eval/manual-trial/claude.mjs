import { ProviderApiKey } from "../../../apps/api/dist/domain/ai-keys/encryption.js";
import { claudeMaxTokens, claudeMeteredCost } from "../../../apps/api/dist/domain/ai/claude-models.js";
import { createClaudeTextAdapter } from "../../../apps/api/dist/domain/ai/provider-adapter.js";
import { JPY_MICROS_PER_YEN } from "../../../packages/contracts/dist/index.js";
import { utf8Bytes } from "./search.mjs";

export const MODEL = "claude-haiku-5-5";
const HIGHER_RATE_INPUT_TOKENS = 100_000;
const TIMEOUT_MS = 300_000;
const REQUEST_OVERHEAD_TOKENS = 4_096;
const IMAGE_PATCH_PIXELS = 28;

export const imageTokens = ({ width, height }) => Math.ceil(width / IMAGE_PATCH_PIXELS) * Math.ceil(height / IMAGE_PATCH_PIXELS);

export const formatYen = (micros) => `${(micros / JPY_MICROS_PER_YEN).toFixed(2)}円`;

export function costMicros(jpyPerUsd, usage) {
  return claudeMeteredCost(MODEL, { version: "manual-trial", jpyPerUsd }, usage).jpyCostMicros;
}

export function largestCost(jpyPerUsd, { input, images, maxOutputTokens }) {
  const inputTokens = utf8Bytes(input) + REQUEST_OVERHEAD_TOKENS + images.reduce((total, image) => total + imageTokens(image), 0);
  if (inputTokens > HIGHER_RATE_INPUT_TOKENS) throw new Error("入力が10万トークンを超えうる。単価が5倍になるので送らない");
  return costMicros(jpyPerUsd, { inputTokens, outputTokens: claudeMaxTokens(maxOutputTokens), regionalRate: true });
}

const imageBlock = ({ pngBase64 }) => ({ type: "image", source: { type: "base64", media_type: "image/png", data: pngBase64 } });

function sendWithImages(send, images) {
  return (url, init) => {
    const body = JSON.parse(init.body);
    const [{ content }] = body.messages;
    return send(url, {
      ...init,
      body: JSON.stringify({ ...body, thinking: { type: "disabled" }, messages: [{ role: "user", content: [...images.map(imageBlock), { type: "text", text: content }] }] }),
    });
  };
}

export function outcomeOf(result) {
  if (result.kind === "succeeded") return "succeeded";
  if (result.uncharged !== undefined) return "rejected";
  return result.kind === "acceptance_unknown" ? "unknown" : "failed";
}

export function createClaudeCaller({ apiKey, sendFor }) {
  const key = new ProviderApiKey(apiKey);
  return async ({ name, request: { input, images, outputSchema, maxOutputTokens } }) => {
    const send = sendFor(name);
    const adapter = createClaudeTextAdapter({
      apiKey: key, modelId: MODEL, timeoutMs: TIMEOUT_MS, fetch: images.length === 0 ? send : sendWithImages(send, images),
    });
    const startedAt = performance.now();
    const result = await adapter.execute({ runId: name, attemptNumber: 1, input, maxOutputTokens, outputSchema });
    return { result, elapsedMs: Math.round(performance.now() - startedAt) };
  };
}
