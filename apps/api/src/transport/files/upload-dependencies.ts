import { readAiAuthorizationSnapshot } from "../../domain/ai/authorization.js";
import { createR2PresignedUploadIssuer, r2UploadOrigin } from "../../domain/files/presigned-upload.js";
import type { FileUploadDependencies } from "./router.js";
import { systemClock } from "../../platform/clock.js";

/** Optional server-only settings; no default credentials or enabled Feature. */
interface FileUploadBindings {
  readonly FILE_UPLOAD_ACCOUNT_ID?: string;
  readonly FILE_UPLOAD_BUCKET_NAME?: string;
  readonly FILE_UPLOAD_ACCESS_KEY_ID?: string;
  readonly FILE_UPLOAD_SECRET_ACCESS_KEY?: string;
  readonly FILE_UPLOAD_FEATURES?: string;
}

export function createR2FileUploadDependencies(
  bindings: CloudflareBindings & FileUploadBindings,
): FileUploadDependencies | undefined {
  if (
    !bindings.FILE_UPLOAD_ACCOUNT_ID || !bindings.FILE_UPLOAD_BUCKET_NAME ||
    !bindings.FILE_UPLOAD_ACCESS_KEY_ID || !bindings.FILE_UPLOAD_SECRET_ACCESS_KEY ||
    !bindings.FILE_UPLOAD_FEATURES
  ) return undefined;

  // Core 6 specifies image input only for unlimited. Do not silently enable
  // text forms or infer upload permission from an arbitrary feature_id.
  if (bindings.FILE_UPLOAD_FEATURES !== "unlimited") return undefined;
  const configuration = {
    accountId: bindings.FILE_UPLOAD_ACCOUNT_ID,
    bucketName: bindings.FILE_UPLOAD_BUCKET_NAME,
    accessKeyId: bindings.FILE_UPLOAD_ACCESS_KEY_ID,
    secretAccessKey: bindings.FILE_UPLOAD_SECRET_ACCESS_KEY,
  };
  return {
    uploadOrigin: r2UploadOrigin(configuration),
    presignedUploadIssuer: createR2PresignedUploadIssuer(configuration),
    async authorizeFeature({ bindings: currentBindings, session, organizationId, featureId }) {
      if (
        (currentBindings as CloudflareBindings & FileUploadBindings).FILE_UPLOAD_FEATURES !== "unlimited" ||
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
  };
}
