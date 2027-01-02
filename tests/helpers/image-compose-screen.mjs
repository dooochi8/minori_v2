import { byId, findAll } from "./min-dom.mjs";

export const FAILED_RUN = { status: "failed", outcome: { kind: "failed", code: "PROVIDER_FAILED" }, artifact_ids: [], result: null, updated_at: "2026-12-30T00:00:00.000Z", input: null };

export const sendButton = ({ container }, { featureId }) => findAll(container, (node) => node.tagName === "BUTTON" && node.getAttribute("aria-describedby") === `${featureId}-generation-note`)[0];
export const note = ({ container }, { featureId }) => byId(container, `${featureId}-generation-note`).textContent;
