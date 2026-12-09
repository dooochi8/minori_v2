import type { VerificationEmailDelivery, VerificationEmailSender } from "./auth.js";
import { EMAIL_VERIFICATION_TTL_SECONDS } from "./email-verification.js";

export const RESEND_EMAILS_ENDPOINT = "https://api.resend.com/emails";
export const RESEND_TIMEOUT_MS = 10_000;

export const VERIFICATION_EMAIL_SUBJECT = "minori のメールアドレスを確認してください";

interface ResendSettings {
  readonly apiKey: string;
  readonly from: string;
}

function resendSettings(bindings: CloudflareBindings): ResendSettings | undefined {
  if (bindings.AUTH_EMAIL_DELIVERY !== "resend") return undefined;
  const apiKey = bindings.RESEND_API_KEY;
  const from = bindings.AUTH_EMAIL_FROM;
  if (!apiKey || !from) return undefined;
  return { apiKey, from };
}

export function isResendConfigured(bindings: CloudflareBindings): boolean {
  return resendSettings(bindings) !== undefined;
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
    const settings = resendSettings(bindings);
    if (settings === undefined) throw new Error("EMAIL_DELIVERY_NOT_CONFIGURED");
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
          to: [delivery.to],
          subject: VERIFICATION_EMAIL_SUBJECT,
          text: verificationEmailText(delivery),
        }),
        signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
      });
    } catch {
      throw new Error("EMAIL_DELIVERY_FAILED_NETWORK");
    }
    await response.body?.cancel();
    if (!response.ok) {
      throw new Error(`EMAIL_DELIVERY_FAILED_${response.status}`);
    }
  };
}
