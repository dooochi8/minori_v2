export function fixedTextProvider({ attempt }) {
  return {
    id: attempt.providerId,
    modelId: attempt.modelId,
    capabilities: new Set(["text"]),
    async execute(request) {
      return {
        kind: "succeeded",
        delivery: "complete",
        output: `fixed-text:${request.runId}:${request.attemptNumber}:${request.input.length}`,
        providerRequestId: `fixed:${request.runId}:${request.attemptNumber}`,
      };
    },
  };
}
