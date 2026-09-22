import {
  createHealthResponse,
  type EmailVerificationResponse,
  type PublicApiError,
  type RegistrationAcceptedResponse,
  type VerificationEmailAcceptedResponse,
  validateEmailVerificationInput,
  validateRegistrationInput,
  validateVerificationEmailRequest,
} from "@minori/contracts";
import { Hono, type Context } from "hono";

import {
  assertAuthBindings,
  createAuthRuntime,
  type AuthRuntimeOptions,
} from "./auth.js";
import {
  consumeEmailVerificationChallenge,
  normalizeReturnTo,
} from "./email-verification.js";

type AppEnvironment = { Bindings: CloudflareBindings };

const MAX_AUTH_BODY_BYTES = 4_096;

function errorBody(code: string, message: string): PublicApiError {
  return { code, message };
}

function hasSameOrigin(
  request: Request,
  developmentOrigin?: string,
): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;

  try {
    const normalizedOrigin = new URL(origin).origin;
    return (
      normalizedOrigin === new URL(request.url).origin ||
      normalizedOrigin === developmentOrigin
    );
  } catch {
    return false;
  }
}

async function readBoundedJson(request: Request): Promise<unknown> {
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_AUTH_BODY_BYTES) {
    throw new Error("AUTH_BODY_TOO_LARGE");
  }

  if (!request.body) throw new Error("AUTH_BODY_INVALID");

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      receivedBytes += value.byteLength;
      if (receivedBytes > MAX_AUTH_BODY_BYTES) {
        void reader.cancel("AUTH_BODY_TOO_LARGE").catch(() => undefined);
        throw new Error("AUTH_BODY_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(receivedBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);

  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error("AUTH_BODY_INVALID");
  }
}

function authRequestFrom(
  source: Request,
  path: string,
  body: unknown,
): Request {
  const url = new URL(source.url);
  url.pathname = path;
  url.search = "";
  const headers = new Headers(source.headers);
  headers.set("content-type", "application/json");
  headers.delete("content-length");

  return new Request(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

function unavailableAuthResponse(context: Context<AppEnvironment>) {
  return context.json(
    errorBody(
      "AUTH_ROUTE_NOT_AVAILABLE",
      "この認証機能は現在利用できません。",
    ),
    404,
  );
}

export function createApp(options: AuthRuntimeOptions = {}) {
  const app = new Hono<AppEnvironment>();

  app.onError((error, context) => {
    const code =
      error instanceof Error && error.message === "AUTH_RUNTIME_UNAVAILABLE"
        ? "AUTH_RUNTIME_UNAVAILABLE"
        : "INTERNAL_ERROR";
    return context.json(
      errorBody(code, "認証サービスを現在利用できません。"),
      503,
    );
  });

  app.get("/api/health", (context) => context.json(createHealthResponse()));

  app.post("/api/auth/sign-up/email", async (context) => {
    const developmentOrigin =
      context.env.APP_ENV === "development"
        ? context.env.AUTH_TRUSTED_ORIGIN
        : undefined;
    if (!hasSameOrigin(context.req.raw, developmentOrigin)) {
      return context.json(
        errorBody("UNTRUSTED_ORIGIN", "この送信元からは登録できません。"),
        403,
      );
    }

    let input: unknown;
    try {
      input = await readBoundedJson(context.req.raw);
    } catch {
      return context.json(
        errorBody("INVALID_REQUEST", "入力内容を確認してください。"),
        400,
      );
    }

    const validation = validateRegistrationInput(input);
    if (!validation.ok) {
      return context.json(
        errorBody("INVALID_REGISTRATION", validation.message),
        400,
      );
    }

    const auth = createAuthRuntime(context.env, options);
    const upstream = await auth.handler(
      authRequestFrom(
        context.req.raw,
        "/api/auth/sign-up/email",
        validation.value,
      ),
    );

    if (!upstream.ok) {
      return context.json(
        errorBody(
          "REGISTRATION_REJECTED",
          "登録を受け付けられませんでした。時間をおいて再度お試しください。",
        ),
        upstream.status >= 500 ? 503 : 400,
      );
    }

    const deliveryAvailable = options.sendVerificationEmail !== undefined;
    const response: RegistrationAcceptedResponse = {
      status: "verification_required",
      emailDelivery: deliveryAvailable ? "test-only" : "unavailable",
      resendAvailable: deliveryAvailable,
      message: deliveryAvailable
        ? "登録を受け付けました。テスト用の確認手段で確認してください。"
        : "登録を受け付けました。確認メールの配送は現在準備中です。",
    };
    return context.json(response, 202);
  });

  app.post("/api/auth/send-verification-email", async (context) => {
    const developmentOrigin =
      context.env.APP_ENV === "development"
        ? context.env.AUTH_TRUSTED_ORIGIN
        : undefined;
    if (!hasSameOrigin(context.req.raw, developmentOrigin)) {
      return context.json(
        errorBody("UNTRUSTED_ORIGIN", "この送信元からは再送できません。"),
        403,
      );
    }
    if (!options.sendVerificationEmail) {
      return context.json(
        errorBody(
          "EMAIL_DELIVERY_UNAVAILABLE",
          "確認メールの再送は現在利用できません。",
        ),
        503,
      );
    }

    let input: unknown;
    try {
      input = await readBoundedJson(context.req.raw);
    } catch {
      return context.json(
        errorBody("INVALID_REQUEST", "入力内容を確認してください。"),
        400,
      );
    }
    const validation = validateVerificationEmailRequest(input);
    if (!validation) {
      return context.json(
        errorBody("INVALID_REQUEST", "入力内容を確認してください。"),
        400,
      );
    }

    const auth = createAuthRuntime(context.env, options);
    const upstream = await auth.handler(
      authRequestFrom(
        context.req.raw,
        "/api/auth/send-verification-email",
        {
          email: validation.email,
          callbackURL: normalizeReturnTo(validation.returnTo),
        },
      ),
    );
    if (!upstream.ok) {
      return context.json(
        errorBody("RESEND_REJECTED", "再送を受け付けられませんでした。"),
        upstream.status >= 500 ? 503 : 400,
      );
    }
    const response: VerificationEmailAcceptedResponse = { status: "accepted" };
    return context.json(response);
  });

  app.post("/api/auth/verify-email", async (context) => {
    const developmentOrigin =
      context.env.APP_ENV === "development"
        ? context.env.AUTH_TRUSTED_ORIGIN
        : undefined;
    if (!hasSameOrigin(context.req.raw, developmentOrigin)) {
      return context.json(
        errorBody("UNTRUSTED_ORIGIN", "この送信元からは確認できません。"),
        403,
      );
    }
    assertAuthBindings(context.env);

    let input: unknown;
    try {
      input = await readBoundedJson(context.req.raw);
    } catch {
      return context.json(
        errorBody("INVALID_REQUEST", "確認リンクを確認してください。"),
        400,
      );
    }
    const validation = validateEmailVerificationInput(input);
    if (!validation) {
      return context.json(
        errorBody("INVALID_REQUEST", "確認リンクを確認してください。"),
        400,
      );
    }

    const result = await consumeEmailVerificationChallenge(
      context.env.DB,
      validation.token,
    );
    if (!result.ok) {
      return context.json(
        errorBody(
          "VERIFICATION_LINK_INVALID",
          "この確認リンクは無効、使用済み、または期限切れです。",
        ),
        400,
      );
    }

    const response: EmailVerificationResponse = {
      status: "verified",
      continueTo: normalizeReturnTo(validation.returnTo),
    };
    return context.json(response);
  });

  app.on(["GET", "HEAD"], "/api/auth/verify-email", (context) =>
    context.json(
      errorBody(
        "VERIFICATION_CONFIRMATION_REQUIRED",
        "画面で確認操作を行ってください。",
      ),
      405,
      { Allow: "POST" },
    ),
  );

  app.post("/api/auth/sign-in/email", unavailableAuthResponse);
  app.get("/api/auth/get-session", unavailableAuthResponse);
  app.post("/api/auth/sign-out", unavailableAuthResponse);

  const requireVerifiedSession = async (
    context: Context<AppEnvironment>,
  ) => {
    const auth = createAuthRuntime(context.env, options);
    const session = await auth.api.getSession({
      headers: context.req.raw.headers,
    });
    return session?.user.emailVerified === true;
  };

  app.all("/api/auth/organization/*", async (context) => {
    const verified = await requireVerifiedSession(context);
    if (!verified) {
      return context.json(
        errorBody(
          "VERIFIED_SESSION_REQUIRED",
          "メール確認済みのログインが必要です。",
        ),
        401,
      );
    }
    return context.json(
      errorBody(
        "ORGANIZATION_ROUTE_NOT_AVAILABLE",
        "園の作成・参加機能は現在利用できません。",
      ),
      404,
    );
  });

  app.get("/api/v1/features", async (context) => {
    const verified = await requireVerifiedSession(context);
    if (!verified) {
      return context.json(
        errorBody(
          "VERIFIED_SESSION_REQUIRED",
          "メール確認済みのログインが必要です。",
        ),
        401,
      );
    }
    return context.json([
      {
        id: "unlimited",
        name: "自由入力",
        available: false,
        ui_type: "chat",
      },
    ]);
  });

  app.all("/api/auth/*", unavailableAuthResponse);

  return app;
}

export const app = createApp();

export default app;

export { createAuthRuntime } from "./auth.js";
export type {
  AuthRuntimeOptions,
  VerificationEmailDelivery,
  VerificationEmailSender,
} from "./auth.js";
