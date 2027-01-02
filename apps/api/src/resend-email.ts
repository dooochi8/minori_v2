import type { VerificationEmailDelivery, VerificationEmailSender } from "./auth.js";
import { invitationPath } from "./domain/tenancy/invitation-link.js";
import {
  InvitationDeliveryUnknownError,
  type InvitationDelivery,
} from "./domain/tenancy/invitation-service.js";
import { EMAIL_VERIFICATION_TTL_SECONDS } from "./email-verification.js";
import type { InvitationDeliveryAdapter } from "./transport/tenancy/invitation-router.js";

export const RESEND_EMAILS_ENDPOINT = "https://api.resend.com/emails";
export const RESEND_TIMEOUT_MS = 10_000;

export const VERIFICATION_EMAIL_SUBJECT = "minori のメールアドレスを確認してください";
export const INVITATION_EMAIL_SUBJECT = "minori の園に招待されました";

interface ResendSettings {
  readonly apiKey: string;
  readonly from: string;
}

interface ResendEmail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

type ResendFailure =
  | { readonly kind: "rejected"; readonly status: number }
  | { readonly kind: "unreachable" };

type ResendOutcome = { readonly kind: "sent" } | ResendFailure;

export type ResendConfig =
  | { readonly kind: "unconfigured" }
  | { readonly kind: "invalid" }
  | { readonly kind: "invitation_origin_invalid"; readonly settings: ResendSettings }
  | { readonly kind: "configured"; readonly settings: ResendSettings; readonly origin: string };

function webOrigin(value: string | undefined): string | undefined {
  if (value === undefined || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  return url.protocol === "https:" || url.protocol === "http:" ? url.origin : undefined;
}

export function parseResendConfig(bindings: CloudflareBindings): ResendConfig {
  const mode: string | undefined = bindings.AUTH_EMAIL_DELIVERY;
  if (mode === undefined || mode === "unavailable") return { kind: "unconfigured" };
  const apiKey = bindings.RESEND_API_KEY;
  const from = bindings.AUTH_EMAIL_FROM;
  if (mode !== "resend" || !apiKey || !from) return { kind: "invalid" };
  const settings = { apiKey, from };
  const origin = webOrigin(bindings.AUTH_TRUSTED_ORIGIN);
  return origin === undefined ? { kind: "invitation_origin_invalid", settings } : { kind: "configured", settings, origin };
}

async function postResendEmail(
  send: typeof fetch,
  settings: ResendSettings,
  email: ResendEmail,
): Promise<ResendOutcome> {
  let response: Response;
  try {
    response = await send(RESEND_EMAILS_ENDPOINT, {
      method: "POST",
      headers: {
        authorization: `Bearer ${settings.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        from: settings.from,
        to: [email.to],
        subject: email.subject,
        text: email.text,
      }),
      signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
    });
  } catch {
    return { kind: "unreachable" };
  }
  await response.body?.cancel().catch(() => undefined);
  return response.ok ? { kind: "sent" } : { kind: "rejected", status: response.status };
}

function resendFailureError(failure: ResendFailure): Error {
  return new Error(
    failure.kind === "rejected" ? `EMAIL_DELIVERY_FAILED_${failure.status}` : "EMAIL_DELIVERY_FAILED_NETWORK",
  );
}

function refusedByResend(failure: ResendFailure): boolean {
  return failure.kind === "rejected" && failure.status >= 400 && failure.status < 500;
}

export function verificationEmailText(delivery: VerificationEmailDelivery): string {
  const minutes = EMAIL_VERIFICATION_TTL_SECONDS / 60;
  return [
    "minori への登録ありがとうございます。",
    "",
    "次のリンクを開いて、メールアドレスの確認を完了してください。",
    delivery.verificationUrl,
    "",
    `リンクの有効期限は${minutes}分です。期限が切れたら、登録画面から確認メールを再送してください。`,
    "このメールに心当たりがない場合は、何もせずに削除してください。",
  ].join("\n");
}

export function createResendVerificationEmailSender(
  send: typeof fetch,
): VerificationEmailSender {
  return async (delivery, { bindings }) => {
    const config = parseResendConfig(bindings);
    if (config.kind !== "configured" && config.kind !== "invitation_origin_invalid") throw new Error("EMAIL_DELIVERY_NOT_CONFIGURED");
    const outcome = await postResendEmail(send, config.settings, {
      to: delivery.to,
      subject: VERIFICATION_EMAIL_SUBJECT,
      text: verificationEmailText(delivery),
    });
    if (outcome.kind !== "sent") throw resendFailureError(outcome);
  };
}

const invitationExpiryFormat = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "long",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function invitationEmailText(origin: string, delivery: InvitationDelivery): string {
  return [
    "minori の園に招待されました。",
    "",
    "このメールアドレスで minori にログイン（はじめての方は登録とメール確認）してから、次のリンクを開いて「招待を受け入れる」を押してください。",
    new URL(invitationPath(delivery), origin).toString(),
    "",
    `リンクの有効期限は${invitationExpiryFormat.format(delivery.expiresAtEpochMs)}（日本時間）です。期限が切れたら、園の管理者に再送を頼んでください。`,
    "招待が再送されると、以前のメールのリンクは使えなくなります。いちばん新しいメールのリンクを開いてください。",
    "このリンクは招待された方だけのものです。ほかの人に転送しないでください。",
    "このメールに心当たりがない場合は、何もせずに削除してください。",
  ].join("\n");
}

export function createResendInvitationEmailSender(
  send: typeof fetch,
): InvitationDeliveryAdapter {
  return async (delivery, { bindings }) => {
    const config = parseResendConfig(bindings);
    if (config.kind !== "configured") throw new Error("EMAIL_DELIVERY_NOT_CONFIGURED");
    const outcome = await postResendEmail(send, config.settings, {
      to: delivery.email,
      subject: INVITATION_EMAIL_SUBJECT,
      text: invitationEmailText(config.origin, delivery),
    });
    if (outcome.kind === "sent") return;
    console.warn(JSON.stringify({ event: "invitation_email_not_sent", outcome }));
    if (refusedByResend(outcome)) throw resendFailureError(outcome);
    throw new InvitationDeliveryUnknownError();
  };
}
