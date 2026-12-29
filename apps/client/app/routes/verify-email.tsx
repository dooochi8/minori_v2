import {
  isEmailVerificationResponse,
  isPublicApiError,
} from "@minori/contracts";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { PhraseText } from "../phrase-text";
import { readBoundedJson } from "../bounded-json.js";
import { postAuth } from "../platform/api-client.js";
import { BrandLink } from "../brand-mark";
import { JellyArrival } from "../jelly-arrival";

const VERIFICATION_RESPONSE_LIMITS = {
  maxBytes: 32 * 1024,
  tooLargeError: "EMAIL_VERIFICATION_RESPONSE_TOO_LARGE",
  missingBodyError: "EMAIL_VERIFICATION_RESPONSE_MISSING",
};

type VerificationState =
  | { kind: "ready" }
  | { kind: "submitting" }
  | { kind: "verified"; continueTo: string }
  | { kind: "error"; message: string };

export function meta() {
  return [
    { title: "メールアドレスの確認 | minori" },
    {
      name: "description",
      content: "minoriの登録メールアドレスを確認します",
    },
  ];
}

export default function VerifyEmail() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const returnTo = searchParams.get("returnTo") ?? "/";
  const [state, setState] = useState<VerificationState>({ kind: "ready" });
  const hasLink = /^[a-f0-9]{64}$/u.test(token);

  async function verify() {
    if (!hasLink || state.kind === "submitting") return;
    setState({ kind: "submitting" });
    try {
      const response = await postAuth("verify-email", { token, returnTo });
      const body = await readBoundedJson(response, VERIFICATION_RESPONSE_LIMITS);
      if (!response.ok || !isEmailVerificationResponse(body)) {
        setState({
          kind: "error",
          message: isPublicApiError(body)
            ? body.message
            : "メールアドレスを確認できませんでした。",
        });
        return;
      }
      window.history.replaceState(null, "", "/verify-email?status=verified");
      setState({ kind: "verified", continueTo: body.continueTo });
    } catch {
      setState({
        kind: "error",
        message: "通信できませんでした。接続を確認して再度お試しください。",
      });
    }
  }

  return (
    <main className="verification-shell">
      <section className="verification-card" aria-labelledby="verify-title">
        <BrandLink size="compact" />
        <h1 id="verify-title" className="verification-title">
          <PhraseText phrases={["メールアドレスを", "確認"]} />
        </h1>

        {!hasLink ? (
          <p className="form-message form-message--error" role="alert">
            確認リンクが正しくありません。最新のメールから開き直してください。
          </p>
        ) : state.kind === "verified" ? (
          <div className="verification-result" role="status">
            <span className="verification-result__check" aria-hidden="true"><JellyArrival icon="done" size="3.5rem" /></span>
            <h2>確認が完了しました</h2>
            <p>メールアドレスを確認しました。ログインしてminoriを始められます。</p>
            <a className="primary-link" href={state.continueTo === "/" ? "/login" : state.continueTo}>
              ログインへ進む
            </a>
          </div>
        ) : (
          <>
            <p className="verification-copy">
              下のボタンを押すまで確認リンクは消費されません。心当たりがない場合は、この画面を閉じてください。
            </p>
            {state.kind === "error" ? (
              <p className="form-message form-message--error" role="alert">
                {state.message}
              </p>
            ) : null}
            <button
              type="button"
              onClick={verify}
              disabled={state.kind === "submitting"}
            >
              {state.kind === "submitting"
                ? "確認しています…"
                : "メールアドレスを確認する"}
            </button>
          </>
        )}
      </section>
    </main>
  );
}
