export const STILL_PENDING = {
  dispatch_status: "pending",
  attempt_status: "queued",
  run_status: "running",
  settlement_status: "not_started",
  reservation_status: "pending",
  results: 0,
};

export function countingProvider() {
  return {
    id: "provider-pending",
    modelId: "model-pending",
    capabilities: new Set(["text"]),
    calls: 0,
    async execute() {
      this.calls += 1;
      return { kind: "succeeded", delivery: "complete", output: "生成結果", providerRequestId: `provider-call-${this.calls}` };
    },
  };
}
