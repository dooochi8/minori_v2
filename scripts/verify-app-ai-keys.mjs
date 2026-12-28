export const LOCAL_AI_KEYS = Object.freeze({
  confirmed: "local-ai-key-confirmed",
  replacement: "local-ai-key-replacement",
  rejected: "local-ai-key-rejected",
  unreachable: "local-ai-key-unreachable",
  revokedAfterFirstUse: "local-ai-key-revoked-after-first-use",
});

const PROVIDERS = Object.freeze({
  "https://api.anthropic.com": { keyHeader: "x-api-key", models: { data: [] }, rejection: { type: "authentication_error" } },
  "https://generativelanguage.googleapis.com": { keyHeader: "x-goog-api-key", models: { models: [] }, rejection: { status: "UNAUTHENTICATED" } },
});

export function createLocalAiKeyServices() {
  const used = new Set();
  const answerFor = (key) => {
    if (key === LOCAL_AI_KEYS.confirmed || key === LOCAL_AI_KEYS.replacement) return "confirmed";
    if (key === LOCAL_AI_KEYS.unreachable) return "unreachable";
    if (!key.startsWith(LOCAL_AI_KEYS.revokedAfterFirstUse) || used.has(key)) return "rejected";
    used.add(key);
    return "confirmed";
  };
  return {
    aiKeys: {
      async fetchProvider(url, init) {
        const { origin } = new URL(url);
        if (!Object.hasOwn(PROVIDERS, origin)) throw new Error(`検証用の応答を持たない宛先: ${origin}`);
        const { keyHeader, models, rejection } = PROVIDERS[origin];
        const key = new Headers(init.headers).get(keyHeader) ?? "";
        const answer = answerFor(key);
        if (answer === "unreachable") return Response.json({ error: {} }, { status: 503 });
        return answer === "confirmed" ? Response.json(models) : Response.json({ error: rejection }, { status: 401 });
      },
    },
  };
}
