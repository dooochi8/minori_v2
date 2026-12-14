import { CONSENT_DOCUMENTS, isConsentDocumentKind, type ConsentDocumentKind } from "@minori/contracts";
import { useParams } from "react-router";

import { PhraseText } from "../phrase-text";
import "../consent/styles.css";

const TITLE_PHRASES: Record<ConsentDocumentKind, readonly string[]> = {
  terms: ["利用規約"],
  privacy: ["プライバシー", "ポリシー"],
};

const DRAFT_SECTIONS: Record<ConsentDocumentKind, readonly string[]> = {
  terms: [
    "この利用規約は仮の文書です。正式な文面は公開前に差し替えます。",
    "minoriは、保育の文章とアイデアづくりを支援するサービスです。AIの出力は下書きであり、使う前に内容を確認してください。",
    "同意を撤回すると、ログアウトし、再び同意するまでサービスを使えません。アカウントとデータは残ります。",
  ],
  privacy: [
    "このプライバシーポリシーは仮の文書です。正式な文面は公開前に差し替えます。",
    "同意の記録には、文書の種類、版、同意した日時だけを残します。文書の本文やIPアドレスは記録しません。",
    "同意は設定画面からいつでも撤回できます。",
  ],
};

export function meta() {
  return [
    { title: "利用規約とプライバシーポリシー | minori" },
    { name: "description", content: "minoriの利用規約とプライバシーポリシー（仮の文書）" },
  ];
}

export default function Legal() {
  const kind = useParams().document;

  return (
    <main className="session-entry" aria-labelledby="legal-title">
      <article className="session-entry__card legal-document">
        <a className="brand brand--compact touch-target" href="/">minori</a>
        {isConsentDocumentKind(kind) ? (
          <>
            <p className="step-label">{CONSENT_DOCUMENTS[kind].version} 版</p>
            <h1 id="legal-title"><PhraseText phrases={TITLE_PHRASES[kind]} /></h1>
            {DRAFT_SECTIONS[kind].map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
          </>
        ) : (
          <>
            <h1 id="legal-title"><PhraseText phrases={["文書が", "見つかりません"]} /></h1>
            <p><a href={CONSENT_DOCUMENTS.terms.path}>利用規約</a>または<a href={CONSENT_DOCUMENTS.privacy.path}>プライバシーポリシー</a>を開いてください。</p>
          </>
        )}
      </article>
    </main>
  );
}
