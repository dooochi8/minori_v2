import { CONSENT_DOCUMENTS } from "@minori/contracts";

import { PhraseText } from "../phrase-text";
import {
  CONTACT_ADDRESS,
  SUPPORT_MAIL_ITEMS,
  SUPPORT_PRIVACY_NOTE,
  SUPPORT_REPLY_GUIDE,
  supportMailtoHref,
} from "../support/contact";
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
        <a className="brand brand--compact touch-target" href="/">minori</a>
        <h1 id="support-title">サポート</h1>
        <p>使い方のご相談や不具合のお知らせは、メールで受け付けています。ログインできないときも、こちらへご連絡ください。</p>

        <section aria-labelledby="support-contact-title">
          <h2 id="support-contact-title">お問い合わせ先</h2>
          <p className="support-page__address"><a href={`mailto:${CONTACT_ADDRESS}`}>{CONTACT_ADDRESS}</a></p>
          <a className="primary-link support-page__compose" href={supportMailtoHref()}>メールで問い合わせる</a>
          <p>{SUPPORT_REPLY_GUIDE}</p>
        </section>

        <section aria-labelledby="support-mail-title">
          <h2 id="support-mail-title"><PhraseText phrases={["メールに", "書いてほしいこと"]} /></h2>
          <ul>
            {SUPPORT_MAIL_ITEMS.map((item) => (
              <li key={item.label}><strong>{item.label}</strong>（{item.hint}）</li>
            ))}
          </ul>
          <p className="support-page__caution">{SUPPORT_PRIVACY_NOTE}画面の写真を添えるときも、個人が分かる部分が写らないようにしてください。</p>
        </section>

        <section aria-labelledby="support-deletion-title">
          <h2 id="support-deletion-title">アカウントの削除</h2>
          <p>ログインして、<a href="/settings">設定</a>のいちばん下にある「アカウントの削除」から依頼できます。</p>
        </section>

        <section aria-labelledby="support-documents-title">
          <h2 id="support-documents-title">規約とポリシー</h2>
          <ul className="support-page__documents">
            <li><a href={CONSENT_DOCUMENTS.terms.path}>{CONSENT_DOCUMENTS.terms.title}</a></li>
            <li><a href={CONSENT_DOCUMENTS.privacy.path}>{CONSENT_DOCUMENTS.privacy.title}</a></li>
          </ul>
        </section>
      </article>
    </main>
  );
}
