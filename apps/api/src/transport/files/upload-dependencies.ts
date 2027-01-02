import { readAiAuthorizationSnapshot } from "../../domain/ai/authorization.js";
import { createR2PresignedUploadIssuer, isR2UploadConfiguration, r2UploadOrigin } from "../../domain/files/presigned-upload.js";
import type { FileUploadConnection } from "./router.js";
import { systemClock } from "../../platform/clock.js";

export function connectR2FileUploads(bindings: CloudflareBindings): FileUploadConnection {
  if (!bindings.FILE_UPLOAD_FEATURES) return { kind: "unconfigured" };
  const configuration = {
    accountId: bindings.FILE_UPLOAD_ACCOUNT_ID,
    bucketName: bindings.FILE_UPLOAD_BUCKET_NAME,
    accessKeyId: bindings.FILE_UPLOAD_ACCESS_KEY_ID,
    secretAccessKey: bindings.FILE_UPLOAD_SECRET_ACCESS_KEY,
  };
  // Core 6 specifies image input only for unlimited. Do not silently enable
  // text forms or infer upload permission from an arbitrary feature_id.
  if (bindings.FILE_UPLOAD_FEATURES !== "unlimited" || !isR2UploadConfiguration(configuration)) return { kind: "invalid" };
  return {
    kind: "configured",
    dependencies: {
      uploadOrigin: r2UploadOrigin(configuration),
      presignedUploadIssuer: createR2PresignedUploadIssuer(configuration),
      async authorizeFeature({ bindings: currentBindings, session, organizationId, featureId }) {
        if (
          currentBindings.FILE_UPLOAD_FEATURES !== "unlimited" ||
          featureId !== "unlimited"
        ) return false;
        const result = await readAiAuthorizationSnapshot(currentBindings.DB, {
          sessionId: session.sessionId, userId: session.userId,
          organizationId, nowEpochMs: systemClock.epochMs(),
        });
        if (!result.ok && result.reason === "state_invalid") {
          throw new Error("FILE_FEATURE_UNAVAILABLE");
        }
        return result.ok;
      },
    },
  };
}
