import { createDatabase } from "@minori/db";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { organization } from "better-auth/plugins";

export interface VerificationEmailDelivery {
  to: string;
  verificationUrl: string;
  token: string;
}

export type VerificationEmailSender = (
  delivery: VerificationEmailDelivery,
) => Promise<void>;

export interface AuthRuntimeOptions {
  sendVerificationEmail?: VerificationEmailSender;
}

function assertAuthBindings(
  bindings: CloudflareBindings,
): asserts bindings is CloudflareBindings & {
  AUTH_SECRET: string;
  DB: D1Database;
} {
  if (!bindings.DB || typeof bindings.AUTH_SECRET !== "string") {
    throw new Error("AUTH_RUNTIME_UNAVAILABLE");
  }
  if (bindings.AUTH_SECRET.length < 32) {
    throw new Error("AUTH_RUNTIME_UNAVAILABLE");
  }
}

export function createAuthRuntime(
  bindings: CloudflareBindings,
  options: AuthRuntimeOptions = {},
) {
  assertAuthBindings(bindings);
  const database = createDatabase(bindings.DB);
  const sendVerificationEmail = options.sendVerificationEmail;

  return betterAuth({
    database: drizzleAdapter(database, {
      provider: "sqlite",
      transaction: false,
    }),
    secret: bindings.AUTH_SECRET,
    basePath: "/api/auth",
    trustedOrigins:
      bindings.APP_ENV === "development" &&
      typeof bindings.AUTH_TRUSTED_ORIGIN === "string"
        ? [bindings.AUTH_TRUSTED_ORIGIN]
        : [],
    emailAndPassword: {
      enabled: true,
      autoSignIn: false,
      requireEmailVerification: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: false,
      autoSignInAfterVerification: false,
      ...(sendVerificationEmail
        ? {
            sendVerificationEmail: async ({ user, url, token }) => {
              await sendVerificationEmail({
                to: user.email,
                verificationUrl: url,
                token,
              });
            },
          }
        : {}),
    },
    plugins: [
      organization({
        allowUserToCreateOrganization: async () => false,
        requireEmailVerificationOnInvitation: true,
      }),
    ],
    logger: { disabled: true },
  });
}

export type AuthRuntime = ReturnType<typeof createAuthRuntime>;
