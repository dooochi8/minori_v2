import { signedOutOnly, type SignedOutOnlyControls, type SignedOutSession } from "../app-shell";
import { PhraseText } from "../phrase-text";
import { BrandLink } from "../brand-mark";

function SignedOutInvitation({ session, hasToken }: { session: SignedOutSession; hasToken: boolean }) {
  return (
    <main className="session-entry" aria-labelledby="invitation-title">
      <section className="session-entry__card">
        <BrandLink size="compact" />
        <h1 id="invitation-title"><PhraseText phrases={["園への", "招待が", "あります"]} /></h1>
        {session.message ? <p className="form-message form-message--accepted" role="status">{session.message}</p> : null}
        {hasToken ? (
          <>
            <p>ログイン後に招待を受け入れます。招待リンクの内容はログイン・登録の画面へ引き渡さず、保存もしません。</p>
            <ol>
              <li>招待先のメールアドレスでログインまたは登録し、メール確認を完了する</li>
              <li>ログイン後、元の最新招待メールをもう一度開く（この画面からの自動復帰は行いません）</li>
              <li>招待画面で「招待を受け入れる」を明示的に押す</li>
            </ol>
          </>
        ) : <p className="form-message form-message--error" role="alert">招待リンクを確認できません。最新の招待メールのリンクを開き直してください。</p>}
        <div className="session-entry__actions">
          <a className="primary-link" href="/login">ログイン</a>
          <a className="secondary-link" href="/register">アカウントを作成</a>
        </div>
      </section>
    </main>
  );
}

export function invitationSessionEntry(controls: SignedOutOnlyControls, hasToken: boolean) {
  return signedOutOnly(controls, (session) => <SignedOutInvitation session={session} hasToken={hasToken} />);
}
