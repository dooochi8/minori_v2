import { discardProvidedSnapshot, findOwnedRun, readProvidableSnapshot } from "../../domain/feedback/submissions.js";
import type { OrganizationAccessCheck, VerifiedSession } from "../../session-state.js";

export type QualityImprovementTargetCheck = "providable" | "not_found" | "not_providable";

export interface QualityImprovementConsentHooks {
  readonly checkTarget: (input: {
    readonly request: Request;
    readonly bindings: CloudflareBindings;
    readonly session: VerifiedSession;
    readonly runId: string;
    readonly nowMs: number;
  }) => Promise<QualityImprovementTargetCheck>;
  readonly withdrawalEffects: (database: D1Database, userId: string, consentId: string, nowMs: number) => readonly D1PreparedStatement[];
}

export function createQualityImprovementConsentHooks(authorize: OrganizationAccessCheck): QualityImprovementConsentHooks {
  return {
    checkTarget: async ({ request, bindings, session, runId, nowMs }) => {
      const run = await findOwnedRun(bindings.DB, session.userId, runId);
      if (run === null) return "not_found";
      const authorized = await authorize({
        request, bindings, sessionId: session.sessionId, userId: session.userId, organizationId: run.organizationId,
      });
      if (!authorized) return "not_found";
      return run.rateable && (await readProvidableSnapshot(bindings.DB, session.userId, runId, nowMs)) !== null
        ? "providable"
        : "not_providable";
    },
    withdrawalEffects: (database, userId, consentId, nowMs) => [discardProvidedSnapshot(database, userId, consentId, nowMs)],
  };
}
