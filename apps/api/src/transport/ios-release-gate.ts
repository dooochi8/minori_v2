import {
  APP_RELEASE_POLICY_INVALID_CODE,
  APP_RELEASE_POLICY_INVALID_MESSAGE,
  APP_UPDATE_REQUIRED_CODE,
  APP_UPDATE_REQUIRED_MESSAGE,
  APP_UPDATE_REQUIRED_STATUS,
  IOS_APP_BUILD_HEADER,
  IOS_APP_VERSION_HEADER,
  decideIosRelease,
  parseIosReleasePolicy,
} from "@minori/contracts";
import { createMiddleware } from "hono/factory";

import { errorBody, NO_STORE_HEADERS } from "../auth-http.js";

export function createIosReleaseGate() {
  return createMiddleware<{ Bindings: CloudflareBindings }>(async (context, next) => {
    const policy = parseIosReleasePolicy(context.env.IOS_MIN_APP_RELEASE);
    if (policy.kind === "invalid") {
      return context.json(
        errorBody(APP_RELEASE_POLICY_INVALID_CODE, APP_RELEASE_POLICY_INVALID_MESSAGE),
        503,
        NO_STORE_HEADERS,
      );
    }
    if (policy.kind === "minimum") {
      const decision = decideIosRelease(policy.minimum, {
        version: context.req.header(IOS_APP_VERSION_HEADER) ?? null,
        build: context.req.header(IOS_APP_BUILD_HEADER) ?? null,
      });
      if (decision === "update_required") {
        return context.json(
          errorBody(APP_UPDATE_REQUIRED_CODE, APP_UPDATE_REQUIRED_MESSAGE),
          APP_UPDATE_REQUIRED_STATUS,
          NO_STORE_HEADERS,
        );
      }
    }
    await next();
  });
}
