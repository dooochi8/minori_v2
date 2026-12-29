import { APP_UPDATE_REQUIRED_MESSAGE } from "@minori/contracts";

import { PhraseText } from "../phrase-text";

export function UpdateRequiredGate() {
  return (
    <main className="session-entry" aria-labelledby="update-required-title">
      <section className="session-entry__card">
        <span className="brand brand--compact">minori</span>
        <h1 id="update-required-title"><PhraseText phrases={["新しい版が", "あります"]} /></h1>
        <p className="form-message form-message--error" role="alert">{APP_UPDATE_REQUIRED_MESSAGE}</p>
        <p>更新が終わったら、アプリを開き直してください。</p>
      </section>
    </main>
  );
}
