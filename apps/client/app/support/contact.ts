export const CONTACT_ADDRESS = "fslno2328@gmail.com";

export const CONTACT_MAILTO = `mailto:${CONTACT_ADDRESS}`;

export const SUPPORT_MAIL_ITEMS = [
  { label: "園名", hint: "所属している園の名前" },
  { label: "お使いの端末", hint: "例：iPhone のアプリ、パソコンの Chrome" },
  { label: "いつ・どの画面で・何をしたか", hint: "例：今朝9時ごろ、メール返信の画面で「返信文面を生成」を押した" },
  { label: "表示されたメッセージ", hint: "画面に出た文をそのまま" },
] as const;

export const SUPPORT_PRIVACY_NOTE = "子どもや保護者の名前・写真など、個人が分かる情報は書かないでください。スクリーンショットを添えるときも、個人が分かる部分が写らないようにしてください。";

const MAIL_SUBJECT = "minori へのお問い合わせ";

const MAIL_BODY = [...SUPPORT_MAIL_ITEMS.map((item) => `${item.label}：`), "", `※${SUPPORT_PRIVACY_NOTE}`].join("\r\n");

export const SUPPORT_COMPOSE_MAILTO = `${CONTACT_MAILTO}?subject=${encodeURIComponent(MAIL_SUBJECT)}&body=${encodeURIComponent(MAIL_BODY)}`;
