import { betterAuth } from "better-auth";
import { organization, twoFactor } from "better-auth/plugins";

/**
 * Schema-generation-only Better Auth configuration.
 *
 * Runtime authentication intentionally belongs to the API package. Keeping a
 * database adapter out of this config prevents schema generation from opening
 * or mutating a database; the package script supplies Drizzle + SQLite to the
 * official CLI explicitly.
 */
export const auth = betterAuth({
  plugins: [organization(), twoFactor()],
});
