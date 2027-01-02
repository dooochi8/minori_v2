import { AwsClient } from "aws4fetch";

import {
  FileStorageError,
  type PresignedUploadIssuer,
} from "./index.js";
import { systemClock } from "../../platform/clock.js";

export interface R2UploadConfiguration {
  readonly accountId: string;
  readonly bucketName: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
}

export function isR2UploadConfiguration(
  candidate: { readonly [Setting in keyof R2UploadConfiguration]: string | undefined },
): candidate is R2UploadConfiguration {
  const { accountId = "", bucketName = "", accessKeyId = "", secretAccessKey = "" } = candidate;
  return /^[a-f0-9]{32}$/u.test(accountId) &&
    /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/u.test(bucketName) &&
    /^[a-f0-9]{32}$/u.test(accessKeyId) &&
    /^[a-f0-9]{64}$/u.test(secretAccessKey);
}

export function r2UploadOrigin(configuration: R2UploadConfiguration): string {
  if (!isR2UploadConfiguration(configuration)) throw new FileStorageError("presigned_upload_unavailable");
  return `https://${configuration.accountId}.r2.cloudflarestorage.com`;
}

function canonicalPrivateKey(key: string): boolean {
  const parts = key.split("/");
  if (parts.length !== 4 || parts[0] !== "private" || !key.endsWith(".png")) return false;
  try {
    return parts.slice(1).every((part) =>
      part.length > 0 && part.length <= 384 && part !== "." && part !== ".." &&
      encodeURIComponent(decodeURIComponent(part)) === part,
    );
  } catch {
    return false;
  }
}

export function createR2PresignedUploadIssuer(
  configuration: R2UploadConfiguration,
  options: { readonly now?: () => number } = {},
): PresignedUploadIssuer {
  const origin = r2UploadOrigin(configuration);
  const bucketName = configuration.bucketName;
  const client = new AwsClient({
    accessKeyId: configuration.accessKeyId,
    secretAccessKey: configuration.secretAccessKey,
    service: "s3",
    region: "auto",
  });
  return {
    async issue(request) {
      try {
        const now = options.now?.() ?? systemClock.epochMs();
        if (
          !Number.isSafeInteger(now) || now < 0 ||
          !canonicalPrivateKey(request.objectKey) || request.contentType !== "image/png" ||
          !Number.isSafeInteger(request.maxBytes) || request.maxBytes < 1 ||
          request.maxBytes > 5 * 1024 * 1024 ||
          !Number.isSafeInteger(request.expiresAtMs) || request.expiresAtMs <= now ||
          request.expiresAtMs - now > 900_000
        ) throw new Error("invalid upload contract");

        // SigV4 has second precision. Never round expiry past the D1 deadline.
        const signingTime = Math.floor(now / 1_000) * 1_000;
        const seconds = Math.floor((request.expiresAtMs - signingTime) / 1_000);
        if (seconds < 1 || seconds > 900 || signingTime + seconds * 1_000 <= now) {
          throw new Error("upload deadline passed");
        }
        // The key already contains encoded tenant segments; encode percent signs
        // again so S3 addresses that exact stored key, not a decoded alternative.
        const path = request.objectKey.split("/").map(encodeURIComponent).join("/");
        const url = new URL(`${origin}/${bucketName}/${path}`);
        url.searchParams.set("X-Amz-Expires", String(seconds));
        const signed = await client.sign(url, {
          method: "PUT",
          headers: {
            "content-type": request.contentType,
            "content-length": String(request.maxBytes),
          },
          aws: {
            signQuery: true,
            // aws4fetch excludes Content-Type/Length unless explicitly enabled.
            allHeaders: true,
            datetime: new Date(signingTime).toISOString().replace(/[:-]|\.\d{3}/gu, ""),
          },
        });
        if (new URL(signed.url).searchParams.get("X-Amz-SignedHeaders") !== "content-length;content-type;host") {
          throw new Error("required signature binding missing");
        }
        return Object.freeze({ ...request, method: "PUT" as const, url: signed.url });
      } catch {
        // Never expose credentials, request URLs, or the SDK's error text.
        throw new FileStorageError("presigned_upload_unavailable");
      }
    },
  };
}
