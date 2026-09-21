const DEFAULT_POLICY = Object.freeze({
  issuer: "https://auth.invalid.example",
  audience: "https://api.invalid.example",
  clientId: "minori-ios-public",
  allowedAlgorithms: ["ES256", "EdDSA"],
  accessTokenMaxAgeSeconds: 15 * 60,
  clockSkewSeconds: 60,
  absoluteSessionSeconds: 30 * 24 * 60 * 60,
  inactivitySeconds: 14 * 24 * 60 * 60,
  importantOperationReauthSeconds: 5 * 60,
});

function deny(reasons, reason) {
  if (!reasons.includes(reason)) reasons.push(reason);
}

function isFiniteInteger(value) {
  return Number.isInteger(value) && Number.isFinite(value);
}

/**
 * Fixture-only policy oracle. It does not parse or verify JWT signatures and
 * must never be used as an authentication implementation.
 */
export function evaluateSyntheticRequest(testCase, overrides = {}) {
  const policy = { ...DEFAULT_POLICY, ...overrides };
  const { now, token, request, server } = testCase;
  const reasons = [];

  if (!policy.allowedAlgorithms.includes(token.header?.alg)) {
    deny(reasons, "algorithm_not_allowed");
  }
  if (token.header?.typ !== "at+jwt") deny(reasons, "wrong_token_type");
  if (token.claims?.iss !== policy.issuer) deny(reasons, "issuer_mismatch");

  // This PoC intentionally uses one resource per access token. Arrays are
  // rejected to keep the scope-to-resource relation unambiguous.
  if (typeof token.claims?.aud !== "string" || token.claims.aud !== policy.audience) {
    deny(reasons, "audience_mismatch");
  }

  const { exp, iat, auth_time: authTime } = token.claims ?? {};
  if (![exp, iat, authTime].every(isFiniteInteger)) {
    deny(reasons, "invalid_time_claim");
  } else {
    if (now >= exp) deny(reasons, "token_expired");
    if (iat > now + policy.clockSkewSeconds) deny(reasons, "issued_in_future");
    if (authTime > now) deny(reasons, "authentication_time_in_future");
    if (exp <= iat || exp - iat > policy.accessTokenMaxAgeSeconds) {
      deny(reasons, "token_lifetime_exceeded");
    }
  }

  const scopes = new Set(
    typeof token.claims?.scope === "string"
      ? token.claims.scope.split(/\s+/u).filter(Boolean)
      : [],
  );
  if (!scopes.has(request.requiredScope)) deny(reasons, "scope_missing");
  if (typeof token.claims?.sub !== "string" || token.claims.sub.length === 0) {
    deny(reasons, "subject_missing");
  }
  if (token.claims?.client_id !== policy.clientId) deny(reasons, "client_id_mismatch");
  if (typeof token.claims?.jti !== "string" || token.claims.jti.length === 0) {
    deny(reasons, "token_id_missing");
  }
  if (typeof token.claims?.sid !== "string" || token.claims.sid.length === 0) {
    deny(reasons, "session_id_missing");
  }

  // Claims are not accepted as current authorization state. These checks
  // model the live server lookup required for immediate revocation.
  if (!server.user?.enabled) deny(reasons, "user_disabled");
  if (!server.user?.emailVerified) deny(reasons, "email_unverified");
  if (server.user?.id !== token.claims?.sub) deny(reasons, "user_subject_mismatch");
  if (server.session?.id !== token.claims?.sid || !server.session?.active) {
    deny(reasons, "session_inactive");
  }
  if (server.session?.userId !== token.claims?.sub) {
    deny(reasons, "session_subject_mismatch");
  }
  if (isFiniteInteger(server.user?.validAfter) && iat <= server.user.validAfter) {
    deny(reasons, "logout_all_cutoff");
  }
  if (isFiniteInteger(server.session?.validAfter) && iat <= server.session.validAfter) {
    deny(reasons, "session_cutoff");
  }

  if (
    !isFiniteInteger(server.session?.startedAt) ||
    now >= server.session.startedAt + policy.absoluteSessionSeconds
  ) {
    deny(reasons, "absolute_session_expired");
  }
  if (
    !isFiniteInteger(server.session?.lastEligibleUserActivityAt) ||
    now >= server.session.lastEligibleUserActivityAt + policy.inactivitySeconds
  ) {
    deny(reasons, "inactive_session_expired");
  }

  if (
    server.membership?.organizationId !== request.organizationId ||
    server.membership?.status !== "active"
  ) {
    deny(reasons, "membership_inactive");
  }
  if (server.membership?.userId !== token.claims?.sub) {
    deny(reasons, "membership_subject_mismatch");
  }
  if (
    request.allowedCurrentRoles?.length > 0 &&
    !request.allowedCurrentRoles.includes(server.membership?.role)
  ) {
    deny(reasons, "current_role_forbidden");
  }

  if (request.importantOperation) {
    const evidence = server.reauthentication;
    if (!evidence) {
      deny(reasons, "reauthentication_evidence_missing");
    } else {
      if (!evidence.completed) deny(reasons, "reauthentication_incomplete");
      if (evidence.userId !== token.claims?.sub) {
        deny(reasons, "reauthentication_subject_mismatch");
      }
      if (evidence.sessionId !== token.claims?.sid) {
        deny(reasons, "reauthentication_session_mismatch");
      }
      if (!isFiniteInteger(evidence.completedAt) || evidence.completedAt > now) {
        deny(reasons, "reauthentication_time_invalid");
      } else if (now - evidence.completedAt > policy.importantOperationReauthSeconds) {
        deny(reasons, "reauthentication_required");
      }
    }
  }

  return { allowed: reasons.length === 0, reasons };
}

export { DEFAULT_POLICY };
