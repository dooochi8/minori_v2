import { TWO_FACTOR_LIMITS } from "@minori/contracts";
import { createDatabase } from "@minori/db";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { bearer, organization, twoFactor } from "better-auth/plugins";

import { TRUSTED_SOURCE_HEADER } from "./auth-rate-limit.js";
import {
  activateEmailVerificationChallenge,
  createBrowserVerificationUrl,
  discardStagedEmailVerificationChallenge,
  EMAIL_VERIFICATION_TTL_SECONDS,
  stageEmailVerificationChallenge,
} from "./email-verification.js";

export interface VerificationEmailDelivery {
  to: string;
  verificationUrl: string;
}

export type VerificationEmailSender = (
  delivery: VerificationEmailDelivery,
  context: { database: D1Database; bindings: CloudflareBindings },
) => Promise<void>;

export type VerificationEmailChannel = "email" | "test-only";

export type AuthRuntimeOptions =
  | { sendVerificationEmail?: undefined; verificationEmailChannel?: undefined }
  | { sendVerificationEmail: VerificationEmailSender; verificationEmailChannel?: VerificationEmailChannel };

const TWO_FACTOR_ISSUER = "minori";
const SESSION_CHECK_PATH = "/get-session";
const EMAIL_RATE_LIMITED_PATHS = ["/sign-up/email", "/send-verification-email"] as const;
const UPSTREAM_RATE_LIMIT_EXEMPTIONS = Object.fromEntries(
  [SESSION_CHECK_PATH, ...EMAIL_RATE_LIMITED_PATHS].map((path) => [path, false as const]),
);

export const SESSION_IDLE_SECONDS = 60 * 60 * 24 * 14;
export const SESSION_ABSOLUTE_SECONDS = 60 * 60 * 24 * 30;

export function assertAuthBindings(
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

export interface AuthRuntimeHooks {
  readonly afterUserCreated?: (user: { readonly id: string; readonly createdAtMs: number }) => Promise<void>;
}

export interface AuthRuntime {
  readonly handler: (request: Request) => Promise<Response>;
}

export function createAuthRuntime(
  bindings: CloudflareBindings,
  options: AuthRuntimeOptions = {},
  hooks: AuthRuntimeHooks = {},
): AuthRuntime {
  assertAuthBindings(bindings);
  const database = createDatabase(bindings.DB);
  const sendVerificationEmail = options.sendVerificationEmail;
  const afterUserCreated = hooks.afterUserCreated;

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
    advanced: { ipAddress: { ipAddressHeaders: [TRUSTED_SOURCE_HEADER] } },
    rateLimit: { enabled: true, customRules: UPSTREAM_RATE_LIMIT_EXEMPTIONS },
    emailAndPassword: {
      enabled: true,
      autoSignIn: false,
      requireEmailVerification: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
    },
    session: {
      expiresIn: SESSION_ABSOLUTE_SECONDS,
      disableSessionRefresh: true,
      freshAge: 0,
    },
    emailVerification: {
      expiresIn: EMAIL_VERIFICATION_TTL_SECONDS,
      sendOnSignUp: true,
      sendOnSignIn: false,
      autoSignInAfterVerification: false,
      ...(sendVerificationEmail
        ? {
            sendVerificationEmail: async ({ user, url }) => {
              const challenge = await stageEmailVerificationChallenge(
                bindings.DB,
                user.id,
                user.email,
              );
              try {
                await sendVerificationEmail(
                  {
                    to: user.email,
                    verificationUrl: createBrowserVerificationUrl(
                      url,
                      challenge.token,
                    ),
                  },
                  { database: bindings.DB, bindings },
                );
              } catch (error) {
                await discardStagedEmailVerificationChallenge(
                  bindings.DB,
                  user.id,
                  challenge,
                );
                throw error;
              }
              const activated = await activateEmailVerificationChallenge(
                bindings.DB,
                user.id,
                user.email,
                challenge,
              );
              if (!activated) throw new Error("VERIFICATION_SUPERSEDED");
            },
          }
        : {}),
    },
    databaseHooks: {
      session: { create: { before: async () => ({ data: { ipAddress: null } }) } },
      ...(afterUserCreated
        ? {
            user: {
              create: {
                after: async (user: { id: string; createdAt: Date }) => {
                  await afterUserCreated({ id: user.id, createdAtMs: user.createdAt.getTime() });
                },
              },
            },
          }
        : {}),
    },
    plugins: [
      bearer({ requireSignature: true }),
      organization({
        allowUserToCreateOrganization: async () => false,
        requireEmailVerificationOnInvitation: true,
      }),
      twoFactor({
        issuer: TWO_FACTOR_ISSUER,
        twoFactorCookieMaxAge: TWO_FACTOR_LIMITS.challengeSeconds,
        backupCodeOptions: {
          amount: TWO_FACTOR_LIMITS.recoveryCodeCount,
          length: TWO_FACTOR_LIMITS.recoveryCodeLength,
          storeBackupCodes: "encrypted",
        },
        totpOptions: { digits: TWO_FACTOR_LIMITS.codeDigits },
        accountLockout: {
          enabled: true,
          maxFailedAttempts: TWO_FACTOR_LIMITS.lockoutFailures,
          durationSeconds: TWO_FACTOR_LIMITS.lockoutSeconds,
        },
      }),
    ],
    logger: { disabled: true },
  });
}

