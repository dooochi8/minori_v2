import type { Context, Hono } from "hono";

import { FileStorageError, readFileAuthorizedElsewhere } from "../../domain/files/index.js";
import {
  listOperatorSupportGrants,
  openSupportResource,
  openSupportRunImage,
  type SupportResourceRequest,
} from "../../domain/support-access/operator-view.js";
import { confirmedOperator, NO_STORE, notFound, unavailable, type OpsEnvironment, type OpsRouterOptions } from "./operator-boundary.js";

type ResourceReader = (context: Context<OpsEnvironment>, request: SupportResourceRequest) => Promise<Response | null>;

const FILE_GONE: ReadonlySet<FileStorageError["code"]> = new Set(["file_not_found", "retention_expired", "file_not_ready"]);

async function runImageResponse(context: Context<OpsEnvironment>, request: SupportResourceRequest): Promise<Response | null> {
  const fileId = await openSupportRunImage(context.env.DB, request);
  if (fileId === null) return null;
  try {
    const file = await readFileAuthorizedElsewhere({ database: context.env.DB, bucket: context.env.FILES }, fileId, request.nowEpochMs);
    return context.body(new Uint8Array(file.bytes).buffer, 200, {
      ...NO_STORE, "content-type": file.contentType, "x-content-type-options": "nosniff",
    });
  } catch (error) {
    if (error instanceof FileStorageError && FILE_GONE.has(error.code)) return null;
    throw error;
  }
}

export function addSupportAccessRoutes(router: Hono<OpsEnvironment>, options: OpsRouterOptions & { readonly now: () => number }): void {
  router.get("/ops/support-access-grants", async (context) => {
    const nowEpochMs = options.now();
    const operator = await confirmedOperator(context, options, nowEpochMs);
    if (operator === null) return notFound(context);
    try {
      const grants = await listOperatorSupportGrants(context.env.DB, operator, nowEpochMs);
      return grants === null ? notFound(context) : context.json({ operator_id: operator.userId, grants }, 200, NO_STORE);
    } catch {
      return unavailable(context);
    }
  });

  const read = (reader: ResourceReader) => async (context: Context<OpsEnvironment>) => {
    const nowEpochMs = options.now();
    const operator = await confirmedOperator(context, options, nowEpochMs);
    if (operator === null) return notFound(context);
    const grantId = context.req.param("grantId") ?? "";
    const resourceId = context.req.param("resourceId") ?? "";
    try {
      return await reader(context, { operator, grantId, resourceId, nowEpochMs }) ?? notFound(context);
    } catch {
      return unavailable(context);
    }
  };
  router.get("/ops/support-access-grants/:grantId/resources/:resourceId", read(async (context, request) => {
    const resource = await openSupportResource(context.env.DB, request);
    return resource === null ? null : context.json(resource, 200, NO_STORE);
  }));
  router.get("/ops/support-access-grants/:grantId/resources/:resourceId/image", read(runImageResponse));
}
