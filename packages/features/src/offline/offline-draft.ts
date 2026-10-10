export const OFFLINE_DRAFT_SCHEMA_VERSION = 1 as const;

export const OFFLINE_DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function offlineDraftStillLive(
  createdAtMs: number,
  expiresAtMs: number,
  nowMs: number,
): boolean {
  return nowMs < expiresAtMs && nowMs - createdAtMs < OFFLINE_DRAFT_TTL_MS;
}

export type DraftFormValue = string | number | boolean | null | readonly string[];

export interface OfflineDraftSubmission {
  readonly featureId: string;
  readonly clientOperationId: string;
  readonly idempotencyKey: string;
}

export interface OfflineDraft {
  readonly schemaVersion: typeof OFFLINE_DRAFT_SCHEMA_VERSION;
  readonly draftId: string;
  readonly userId: string;
  readonly organizationId: string;
  readonly text: string | null;
  readonly formValues: Readonly<Record<string, DraftFormValue>>;
  readonly submission: Readonly<OfflineDraftSubmission>;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
  readonly expiresAtMs: number;
}

export interface CreateOfflineDraftInput {
  readonly draftId: string;
  readonly userId: string;
  readonly organizationId: string;
  readonly text?: string | null;
  readonly formValues?: Readonly<Record<string, DraftFormValue>>;
  readonly submission: OfflineDraftSubmission;
}

export interface OfflineDraftClock {
  readonly nowMs: number;
  readonly ttlMs: number;
}

/** 信頼されたfeature設定。永続化する下書き自身には含めない。 */
export interface OfflineDraftFormContract {
  readonly allowedFields: readonly string[];
}

export type OfflineDraftCollection = readonly OfflineDraft[];

export type MembershipState = "active" | "left" | "suspended";

export interface ResendServerCheck {
  /**
   * `nowMs` と同じ時計読み取りを使う。呼出側は送信直前にサーバーから
   * Session と所属を確認し、その結果だけをこのsnapshotへ渡す。
   */
  readonly checkedAtMs: number;
  readonly session: {
    readonly userId: string;
    readonly valid: boolean;
    readonly emailVerified: boolean;
    readonly expiresAtMs: number;
  } | null;
  readonly membership: {
    readonly userId: string;
    readonly organizationId: string;
    readonly state: MembershipState;
  } | null;
}

export interface OfflineDraftResendContext {
  readonly nowMs: number;
  readonly currentOrganizationId: string | null;
  readonly serverCheck: ResendServerCheck | null;
}

export type OfflineDraftResendBlockedReason =
  | "draft_expired"
  | "server_check_missing"
  | "server_check_not_current"
  | "session_missing"
  | "session_invalid"
  | "email_unverified"
  | "user_mismatch"
  | "organization_not_selected"
  | "organization_mismatch"
  | "membership_missing"
  | "membership_mismatch"
  | "membership_inactive";

export type OfflineDraftResendDecision =
  | {
      readonly allowed: true;
      readonly draftId: string;
      readonly userId: string;
      readonly organizationId: string;
      readonly idempotencyKey: string;
    }
  | {
      readonly allowed: false;
      readonly reason: OfflineDraftResendBlockedReason;
    };

export type OfflineDraftValidationCode =
  | "invalid_identifier"
  | "invalid_timestamp"
  | "invalid_ttl"
  | "empty_payload"
  | "invalid_form_contract"
  | "unknown_form_field"
  | "forbidden_form_field"
  | "invalid_form_value"
  | "invalid_draft"
  | "draft_expired"
  | "draft_scope_conflict"
  | "draft_revision_conflict"
  | "idempotency_conflict";

export class OfflineDraftValidationError extends Error {
  readonly code: OfflineDraftValidationCode;

  constructor(code: OfflineDraftValidationCode, message: string) {
    super(message);
    this.name = "OfflineDraftValidationError";
    this.code = code;
  }
}

const forbiddenFormFields = new Set([
  "token",
  "accesstoken",
  "refreshtoken",
  "idtoken",
  "authtoken",
  "sessiontoken",
  "authorization",
  "cookie",
  "password",
  "secret",
  "attachment",
  "attachmentid",
  "attachments",
  "file",
  "fileid",
  "fileids",
  "files",
  "photo",
  "photoid",
  "photos",
  "audio",
  "audioid",
  "voice",
  "voiceid",
  "blob",
  "binary",
  "base64",
]);

const forbiddenStandaloneTokens = new Set([
  "token",
  "authorization",
  "cookie",
  "password",
  "secret",
  "attachment",
  "attachments",
  "file",
  "files",
  "blob",
  "binary",
  "base64",
]);

const mediaTokens = new Set(["image", "images", "photo", "photos", "audio", "voice"]);
const mediaReferenceTokens = new Set([
  "id",
  "ids",
  "url",
  "uri",
  "data",
  "content",
  "path",
  "key",
  "base64",
  "bytes",
  "name",
  "ref",
  "refs",
  "handle",
  "object",
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function requireExactKeys(
  value: Record<string, unknown>,
  allowedKeys: readonly string[],
  fieldName: string,
): void {
  const allowed = new Set(allowedKeys);
  const unknownKey = Object.keys(value).find((key) => !allowed.has(key));
  if (unknownKey !== undefined) {
    throw new OfflineDraftValidationError(
      "invalid_draft",
      `${fieldName} contains an unsupported property`,
    );
  }
}

function requireIdentifier(value: unknown, fieldName: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new OfflineDraftValidationError(
      "invalid_identifier",
      `${fieldName} must be a non-empty string`,
    );
  }
  return value;
}

function requireTimestamp(value: unknown, fieldName: string): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0
  ) {
    throw new OfflineDraftValidationError(
      "invalid_timestamp",
      `${fieldName} must be a non-negative safe integer`,
    );
  }
  return value;
}

function normalizeFormFieldName(fieldName: string): string {
  return fieldName.toLowerCase().replaceAll(/[^a-z0-9]/gu, "");
}

function formFieldTokens(fieldName: string): readonly string[] {
  return fieldName
    .replaceAll(/([a-z0-9])([A-Z])/gu, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/gu)
    .filter((token) => token.length > 0);
}

function isForbiddenFormField(fieldName: string): boolean {
  const normalized = normalizeFormFieldName(fieldName);
  if (forbiddenFormFields.has(normalized)) return true;

  const tokens = formFieldTokens(fieldName);
  if (tokens.some((token) => forbiddenStandaloneTokens.has(token))) return true;

  return (
    tokens.some((token) => mediaTokens.has(token)) &&
    (tokens.length === 1 ||
      tokens.some((token) => mediaReferenceTokens.has(token)))
  );
}

function validateFormContract(
  value: unknown,
): ReadonlySet<string> {
  if (!isPlainRecord(value)) {
    throw new OfflineDraftValidationError(
      "invalid_form_contract",
      "form contract must be an object",
    );
  }
  requireExactKeys(value, ["allowedFields"], "form contract");
  if (
    !Array.isArray(value.allowedFields) ||
    !value.allowedFields.every(
      (fieldName) => typeof fieldName === "string" && fieldName.trim().length > 0,
    )
  ) {
    throw new OfflineDraftValidationError(
      "invalid_form_contract",
      "form contract fields must be non-empty strings",
    );
  }

  const allowedFields = new Set(value.allowedFields);
  if (allowedFields.size !== value.allowedFields.length) {
    throw new OfflineDraftValidationError(
      "invalid_form_contract",
      "form contract fields must be unique",
    );
  }
  if ([...allowedFields].some((fieldName) => isForbiddenFormField(fieldName))) {
    throw new OfflineDraftValidationError(
      "forbidden_form_field",
      "form contract contains a forbidden field",
    );
  }
  return allowedFields;
}

function cloneFormValue(value: unknown): DraftFormValue {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype) {
    const ownKeys = Reflect.ownKeys(value);
    if (
      ownKeys.length === value.length + 1 &&
      ownKeys.every(
        (key) =>
          key === "length" ||
          (typeof key === "string" && /^(0|[1-9][0-9]*)$/u.test(key)),
      )
    ) {
      const cloned: string[] = [];
      for (let index = 0; index < value.length; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
        if (descriptor === undefined || typeof descriptor.value !== "string") {
          throw new OfflineDraftValidationError(
            "invalid_form_value",
            "form value is outside the offline draft allowlist",
          );
        }
        cloned.push(descriptor.value);
      }
      return Object.freeze(cloned);
    }
  }

  throw new OfflineDraftValidationError(
    "invalid_form_value",
    "form value is outside the offline draft allowlist",
  );
}

function cloneFormValues(
  value: unknown,
  contract: OfflineDraftFormContract,
): Readonly<Record<string, DraftFormValue>> {
  const allowedFields = validateFormContract(contract);
  if (!isPlainRecord(value)) {
    throw new OfflineDraftValidationError(
      "invalid_form_value",
      "formValues must be a plain record",
    );
  }

  const cloned: Record<string, DraftFormValue> = Object.create(null) as Record<
    string,
    DraftFormValue
  >;
  for (const [fieldName, fieldValue] of Object.entries(value)) {
    if (fieldName.trim().length === 0) {
      throw new OfflineDraftValidationError(
        "invalid_form_value",
        "formValues cannot contain an empty field name",
      );
    }
    if (isForbiddenFormField(fieldName)) {
      throw new OfflineDraftValidationError(
        "forbidden_form_field",
        "offline drafts cannot contain auth, attachment or binary fields",
      );
    }
    if (!allowedFields.has(fieldName)) {
      throw new OfflineDraftValidationError(
        "unknown_form_field",
        "form value is not allowed by the trusted feature contract",
      );
    }
    cloned[fieldName] = cloneFormValue(fieldValue);
  }
  return Object.freeze(cloned);
}

function cloneSubmission(value: unknown): Readonly<OfflineDraftSubmission> {
  if (!isPlainRecord(value)) {
    throw new OfflineDraftValidationError(
      "invalid_draft",
      "submission must be an object",
    );
  }
  requireExactKeys(
    value,
    ["featureId", "clientOperationId", "idempotencyKey"],
    "submission",
  );
  return Object.freeze({
    featureId: requireIdentifier(value.featureId, "featureId"),
    clientOperationId: requireIdentifier(
      value.clientOperationId,
      "clientOperationId",
    ),
    idempotencyKey: requireIdentifier(value.idempotencyKey, "idempotencyKey"),
  });
}

function freezeDraft(draft: OfflineDraft): OfflineDraft {
  return Object.freeze(draft);
}

function validatePayload(
  text: unknown,
  formValues: Readonly<Record<string, DraftFormValue>>,
): string | null {
  if (text !== null && typeof text !== "string") {
    throw new OfflineDraftValidationError(
      "invalid_draft",
      "text must be a string or null",
    );
  }
  if (text === null && Object.keys(formValues).length === 0) {
    throw new OfflineDraftValidationError(
      "empty_payload",
      "an offline draft requires text or at least one form value",
    );
  }
  return text;
}

export function createOfflineDraft(
  input: CreateOfflineDraftInput,
  clock: OfflineDraftClock,
  formContract: OfflineDraftFormContract,
): OfflineDraft {
  const nowMs = requireTimestamp(clock.nowMs, "nowMs");
  if (clock.ttlMs !== OFFLINE_DRAFT_TTL_MS) {
    throw new OfflineDraftValidationError(
      "invalid_ttl",
      "ttlMs must be the 7-day device draft lifetime",
    );
  }

  const expiresAtMs = nowMs + OFFLINE_DRAFT_TTL_MS;
  if (!Number.isSafeInteger(expiresAtMs)) {
    throw new OfflineDraftValidationError(
      "invalid_ttl",
      "ttlMs produces an unsafe expiry timestamp",
    );
  }

  const formValues = cloneFormValues(input.formValues ?? {}, formContract);
  const text = validatePayload(input.text ?? null, formValues);

  return freezeDraft({
    schemaVersion: OFFLINE_DRAFT_SCHEMA_VERSION,
    draftId: requireIdentifier(input.draftId, "draftId"),
    userId: requireIdentifier(input.userId, "userId"),
    organizationId: requireIdentifier(input.organizationId, "organizationId"),
    text,
    formValues,
    submission: cloneSubmission(input.submission),
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
    expiresAtMs,
  });
}

/**
 * 永続化adapterから戻ったunknownを検証する。期限切れは復元しない。
 * 任意の追加propertyは復元後のmodelへコピーされない。
 */
export function restoreOfflineDraft(
  value: unknown,
  nowMsInput: number,
  formContract: OfflineDraftFormContract,
): OfflineDraft {
  const nowMs = requireTimestamp(nowMsInput, "nowMs");
  if (!isPlainRecord(value) || value.schemaVersion !== OFFLINE_DRAFT_SCHEMA_VERSION) {
    throw new OfflineDraftValidationError(
      "invalid_draft",
      "unsupported offline draft schema",
    );
  }
  requireExactKeys(
    value,
    [
      "schemaVersion",
      "draftId",
      "userId",
      "organizationId",
      "text",
      "formValues",
      "submission",
      "createdAtMs",
      "updatedAtMs",
      "expiresAtMs",
    ],
    "offline draft",
  );

  const createdAtMs = requireTimestamp(value.createdAtMs, "createdAtMs");
  const updatedAtMs = requireTimestamp(value.updatedAtMs, "updatedAtMs");
  const expiresAtMs = requireTimestamp(value.expiresAtMs, "expiresAtMs");
  if (updatedAtMs < createdAtMs || expiresAtMs <= createdAtMs) {
    throw new OfflineDraftValidationError(
      "invalid_draft",
      "offline draft timestamps are inconsistent",
    );
  }
  if (createdAtMs > nowMs || updatedAtMs > nowMs) {
    throw new OfflineDraftValidationError(
      "invalid_draft",
      "offline draft timestamps cannot be in the future",
    );
  }
  if (!offlineDraftStillLive(createdAtMs, expiresAtMs, nowMs)) {
    throw new OfflineDraftValidationError(
      "draft_expired",
      "expired offline drafts are not restored",
    );
  }

  const formValues = cloneFormValues(value.formValues, formContract);
  const text = validatePayload(value.text, formValues);

  return freezeDraft({
    schemaVersion: OFFLINE_DRAFT_SCHEMA_VERSION,
    draftId: requireIdentifier(value.draftId, "draftId"),
    userId: requireIdentifier(value.userId, "userId"),
    organizationId: requireIdentifier(value.organizationId, "organizationId"),
    text,
    formValues,
    submission: cloneSubmission(value.submission),
    createdAtMs,
    updatedAtMs,
    expiresAtMs,
  });
}

export function updateOfflineDraft(
  draft: OfflineDraft,
  update: {
    readonly text?: string | null;
    readonly formValues?: Readonly<Record<string, DraftFormValue>>;
  },
  nowMsInput: number,
  formContract: OfflineDraftFormContract,
): OfflineDraft {
  const nowMs = requireTimestamp(nowMsInput, "nowMs");
  if (nowMs <= draft.updatedAtMs) {
    throw new OfflineDraftValidationError(
      "draft_revision_conflict",
      "offline draft updates require a strictly newer revision timestamp",
    );
  }
  if (!offlineDraftStillLive(draft.createdAtMs, draft.expiresAtMs, nowMs)) {
    throw new OfflineDraftValidationError(
      "draft_expired",
      "expired drafts cannot be updated",
    );
  }

  const formValues = cloneFormValues(
    update.formValues ?? draft.formValues,
    formContract,
  );
  const text = validatePayload(update.text === undefined ? draft.text : update.text, formValues);
  return freezeDraft({
    ...draft,
    text,
    formValues,
    updatedAtMs: nowMs,
  });
}

export function upsertOfflineDraft(
  drafts: OfflineDraftCollection,
  draft: OfflineDraft,
): OfflineDraftCollection {
  const sameId = drafts.find((candidate) => candidate.draftId === draft.draftId);
  if (
    sameId !== undefined &&
    (sameId.userId !== draft.userId ||
      sameId.organizationId !== draft.organizationId ||
      sameId.submission.clientOperationId !== draft.submission.clientOperationId ||
      sameId.submission.featureId !== draft.submission.featureId)
  ) {
    throw new OfflineDraftValidationError(
      "draft_scope_conflict",
      "a draft ID cannot move across users, organizations or operations",
    );
  }
  if (
    sameId !== undefined &&
    sameId.submission.idempotencyKey !== draft.submission.idempotencyKey
  ) {
    throw new OfflineDraftValidationError(
      "idempotency_conflict",
      "an existing draft must retain its original idempotency key",
    );
  }
  if (
    sameId !== undefined &&
    (sameId.createdAtMs !== draft.createdAtMs ||
      sameId.expiresAtMs !== draft.expiresAtMs ||
      draft.updatedAtMs < sameId.updatedAtMs)
  ) {
    throw new OfflineDraftValidationError(
      "draft_revision_conflict",
      "an existing draft must retain its lifetime and monotonic revision",
    );
  }

  const reusedKey = drafts.find(
    (candidate) =>
      candidate.draftId !== draft.draftId &&
      candidate.userId === draft.userId &&
      candidate.organizationId === draft.organizationId &&
      candidate.submission.idempotencyKey === draft.submission.idempotencyKey,
  );
  if (reusedKey !== undefined) {
    throw new OfflineDraftValidationError(
      "idempotency_conflict",
      "an idempotency key cannot identify multiple drafts in one scope",
    );
  }

  const next = drafts.filter((candidate) => candidate.draftId !== draft.draftId);
  return Object.freeze([...next, draft]);
}

export function listOfflineDrafts(
  drafts: OfflineDraftCollection,
  scope: { readonly userId: string; readonly organizationId: string },
  nowMsInput: number,
): OfflineDraftCollection {
  const nowMs = requireTimestamp(nowMsInput, "nowMs");
  return Object.freeze(
    drafts.filter(
      (draft) =>
        draft.userId === scope.userId &&
        draft.organizationId === scope.organizationId &&
        offlineDraftStillLive(draft.createdAtMs, draft.expiresAtMs, nowMs),
    ),
  );
}

export function clearOfflineDraft(
  drafts: OfflineDraftCollection,
  target: {
    readonly draftId: string;
    readonly userId: string;
    readonly organizationId: string;
  },
): OfflineDraftCollection {
  return Object.freeze(
    drafts.filter(
      (draft) =>
        draft.draftId !== target.draftId ||
        draft.userId !== target.userId ||
        draft.organizationId !== target.organizationId,
    ),
  );
}

export function clearOfflineDraftScope(
  drafts: OfflineDraftCollection,
  scope: { readonly userId: string; readonly organizationId: string },
): OfflineDraftCollection {
  return Object.freeze(
    drafts.filter(
      (draft) =>
        draft.userId !== scope.userId ||
        draft.organizationId !== scope.organizationId,
    ),
  );
}

export function clearDraftsForLogout(
  drafts: OfflineDraftCollection,
  userId: string,
): OfflineDraftCollection {
  return Object.freeze(drafts.filter((draft) => draft.userId !== userId));
}

export function clearDraftsForAccountSwitch(
  drafts: OfflineDraftCollection,
  previousUserId: string,
): OfflineDraftCollection {
  return clearDraftsForLogout(drafts, previousUserId);
}

export function clearExpiredOfflineDrafts(
  drafts: OfflineDraftCollection,
  nowMsInput: number,
): OfflineDraftCollection {
  const nowMs = requireTimestamp(nowMsInput, "nowMs");
  return Object.freeze(
    drafts.filter((draft) =>
      offlineDraftStillLive(draft.createdAtMs, draft.expiresAtMs, nowMs),
    ),
  );
}

function blocked(reason: OfflineDraftResendBlockedReason): OfflineDraftResendDecision {
  return { allowed: false, reason };
}

/**
 * 再送してよいかのdomain判定であり、Session・所属の照会自体は行わない。
 * allowedでも呼出側は同じrequest内で確認したserverCheckに基づいて送信する。
 */
export function decideOfflineDraftResend(
  draft: OfflineDraft,
  context: OfflineDraftResendContext,
): OfflineDraftResendDecision {
  const nowMs = requireTimestamp(context.nowMs, "nowMs");
  if (!offlineDraftStillLive(draft.createdAtMs, draft.expiresAtMs, nowMs)) {
    return blocked("draft_expired");
  }
  if (context.serverCheck === null) return blocked("server_check_missing");
  if (context.serverCheck.checkedAtMs !== nowMs) {
    return blocked("server_check_not_current");
  }

  const { session, membership } = context.serverCheck;
  if (session === null) return blocked("session_missing");
  if (
    session.valid !== true ||
    !Number.isSafeInteger(session.expiresAtMs) ||
    session.expiresAtMs < 0 ||
    nowMs >= session.expiresAtMs
  ) {
    return blocked("session_invalid");
  }
  if (session.emailVerified !== true) return blocked("email_unverified");
  if (session.userId !== draft.userId) return blocked("user_mismatch");
  if (context.currentOrganizationId === null) {
    return blocked("organization_not_selected");
  }
  if (context.currentOrganizationId !== draft.organizationId) {
    return blocked("organization_mismatch");
  }
  if (membership === null) return blocked("membership_missing");
  if (
    membership.userId !== draft.userId ||
    membership.organizationId !== draft.organizationId
  ) {
    return blocked("membership_mismatch");
  }
  if (membership.state !== "active") return blocked("membership_inactive");

  return {
    allowed: true,
    draftId: draft.draftId,
    userId: draft.userId,
    organizationId: draft.organizationId,
    idempotencyKey: draft.submission.idempotencyKey,
  };
}
