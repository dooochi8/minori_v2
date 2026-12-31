import { CONSENT_DOCUMENTS } from "@minori/contracts";

import { PhraseText } from "../phrase-text";
import { CONTACT_ADDRESS, CONTACT_MAILTO, SUPPORT_COMPOSE_MAILTO, SUPPORT_MAIL_ITEMS, SUPPORT_PRIVACY_NOTE } from "../support/contact";
import { BrandLink } from "../brand-mark";
import "../legal/styles.css";
import "../support/styles.css";

export function meta() {
  return [
    { title: "サポート | minori" },
    { name: "description", content: "minoriへのお問い合わせ先と、返答の目安、アカウントの削除の案内" },
  ];
}

export default function Support() {
  return (
    <main className="session-entry" aria-labelledby="support-title">
      <article className="session-entry__card legal-document support-page">
        <BrandLink size="compact" />
        <h1 id="support-title">サポート</h1>
        <p>使い方のご相談や不具合のお知らせは、メールで受け付けています。ログインできないときも、こちらへご連絡ください。</p>

        <section aria-labelledby="support-contact-title">
          <h2 id="support-contact-title">お問い合わせ先</h2>
          <p className="support-page__address"><a href={CONTACT_MAILTO}>{CONTACT_ADDRESS}</a></p>
          <div className="session-entry__actions">
            <a className="primary-link" href={SUPPORT_COMPOSE_MAILTO}>メールで問い合わせる</a>
          </div>
          <p>通常は2営業日以内（土日祝日を除く）を目安にお返事します。即時の対応はお約束できません。</p>
        </section>

        <section aria-labelledby="support-mail-title">
          <h2 id="support-mail-title"><PhraseText phrases={["メールに", "書いてほしいこと"]} /></h2>
          <ul>
            {SUPPORT_MAIL_ITEMS.map((item) => (
              <li key={item.label}><strong>{item.label}</strong>（{item.hint}）</li>
            ))}
          </ul>
          <p className="support-page__caution">{SUPPORT_PRIVACY_NOTE}</p>
          <p>作ったAI結果や園の設定を担当者が見る必要があるときは、返信で担当者コードをお知らせします。見せるかどうかは、AI結果の詳細、園の共有の詳細、設定の画面で、期限を決めて選べます。</p>
        </section>

        <section aria-labelledby="support-deletion-title">
          <h2 id="support-deletion-title">アカウントの削除</h2>
          <p>ログインして、<a href="/settings">設定</a>のいちばん下にある「アカウントの削除」から依頼できます。</p>
        </section>

        <section aria-labelledby="support-documents-title">
          <h2 id="support-documents-title">規約とポリシー</h2>
          <p className="support-page__links">
            <a href={CONSENT_DOCUMENTS.terms.path}>{CONSENT_DOCUMENTS.terms.title}</a>
            <a href={CONSENT_DOCUMENTS.privacy.path}>{CONSENT_DOCUMENTS.privacy.title}</a>
          </p>
        </section>

        <div className="session-entry__actions">
          <a className="secondary-link" href="/login">ログイン画面へ</a>
          <a className="secondary-link" href="/">ホームへ</a>
        </div>
      </article>
    </main>
  );
}
