const TITLE = "利用規約とプライバシーポリシーへの同意が必要です";

export const TERMS_CONSENT_REQUIRED_COPY = {
  title: TITLE,
  hint: "更新された内容への同意の画面を開きます。開かないときは画面を再読み込みしてください。",
} as const;

export const TERMS_CONSENT_REQUIRED_MESSAGE = `${TITLE}。${TERMS_CONSENT_REQUIRED_COPY.hint}`;

export const TERMS_CONSENT_RELOAD_STEP = "画面を再読み込みして同意してから、";

export const TERMS_CONSENT_REQUIRED_RELOAD_MESSAGE = `${TITLE}。${TERMS_CONSENT_RELOAD_STEP}もう一度お試しください。`;
