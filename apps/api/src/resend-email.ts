import type { VerificationEmailDelivery, VerificationEmailSender } from "./auth.js";
import { EMAIL_VERIFICATION_TTL_SECONDS } from "./email-verification.js";

export const RESEND_EMAILS_ENDPOINT = "https://api.resend.com/emails";

export const VERIFICATION_EMAIL_SUBJECT = "minori のメールアドレスを確認してください";

interface ResendSettings {
  readonly apiKey: string;
  readonly from: string;
}

function readResendSettings(bindings: CloudflareBindings): ResendSettings {
  const apiKey = "RESEND_API_KEY" in bindings ? bindings.RESEND_API_KEY : undefined;
  const from = "AUTH_EMAIL_FROM" in bindings ? bindings.AUTH_EMAIL_FROM : undefined;
  if (typeof apiKey !== "string" || apiKey.length === 0) {
    throw new Error("EMAIL_DELIVERY_NOT_CONFIGURED");
  }
  if (typeof from !== "string" || from.length === 0) {
    throw new Error("EMAIL_DELIVERY_NOT_CONFIGURED");
  }
  return { apiKey, from };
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
    const settings = readResendSettings(bindings);
    const response = await send(RESEND_EMAILS_ENDPOINT, {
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
    });
    await response.body?.cancel();
    if (!response.ok) {
      throw new Error(`EMAIL_DELIVERY_FAILED_${response.status}`);
    }
  };
}
