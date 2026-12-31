import type { Context, Hono } from "hono";

import {
  listOperatorSupportGrants,
  openSupportResource,
  openSupportRunImage,
  type SupportResourceRequest,
} from "../../domain/support-access/operator-view.js";
import { errorName } from "../../platform/failure.js";
import { confirmedOperator, NO_STORE, notFound, unavailable, type OpsEnvironment, type OpsRouterOptions } from "./operator-boundary.js";

type ResourceReader = (context: Context<OpsEnvironment>, request: SupportResourceRequest) => Promise<Response | null>;

async function runImageResponse(context: Context<OpsEnvironment>, request: SupportResourceRequest): Promise<Response | null> {
  const image = await openSupportRunImage({ database: context.env.DB, bucket: context.env.FILES }, request);
  return image === null ? null : context.body(new Uint8Array(image.bytes).buffer, 200, {
    ...NO_STORE, "content-type": image.contentType, "x-content-type-options": "nosniff",
  });
}

function supportAccessUnavailable(context: Context<OpsEnvironment>, error: unknown): Response {
  console.error(JSON.stringify({ event: "ops.support_access.unavailable", error: errorName(error) }));
  return unavailable(context);
}

export function addSupportAccessRoutes(router: Hono<OpsEnvironment>, options: OpsRouterOptions & { readonly now: () => number }): void {
  router.get("/ops/support-access-grants", async (context) => {
    const nowEpochMs = options.now();
    const operator = await confirmedOperator(context, options, nowEpochMs);
    if (operator === null) return notFound(context);
    try {
      const grants = await listOperatorSupportGrants(context.env.DB, operator, nowEpochMs);
      return grants === null ? notFound(context) : context.json(grants, 200, NO_STORE);
    } catch (error) {
      return supportAccessUnavailable(context, error);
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
    } catch (error) {
      return supportAccessUnavailable(context, error);
    }
  };
  router.get("/ops/support-access-grants/:grantId/resources/:resourceId", read(async (context, request) => {
    const resource = await openSupportResource(context.env.DB, request);
    return resource === null ? null : context.json(resource, 200, NO_STORE);
  }));
  router.get("/ops/support-access-grants/:grantId/resources/:resourceId/image", read(runImageResponse));
}
