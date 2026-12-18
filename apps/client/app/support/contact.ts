export const SUPPORT_PATH = "/support";

export const CONTACT_ADDRESS = "fslno2328@gmail.com";

export const SUPPORT_REPLY_GUIDE = "通常のお問い合わせには、2営業日以内に返答します。すぐの対応はお約束できません。";

export const SUPPORT_MAIL_SUBJECT = "minori へのお問い合わせ";

export const SUPPORT_MAIL_ITEMS = [
  { label: "園名", hint: "所属している園の名前" },
  { label: "お使いの端末", hint: "例：iPhone のアプリ、パソコンの Chrome" },
  { label: "いつ・どの画面で・何をしたか", hint: "例：今朝9時ごろ、メール返信の画面で作成のボタンを押した" },
  { label: "表示されたメッセージ", hint: "画面に出た文をそのまま" },
] as const;

export const SUPPORT_PRIVACY_NOTE = "子どもや保護者の名前・写真など、個人が分かる情報は書かないでください。";

function mailBody(): string {
  return [
    ...SUPPORT_MAIL_ITEMS.map((item) => `${item.label}：`),
    "",
    `※${SUPPORT_PRIVACY_NOTE}`,
  ].join("\n");
}

export function supportMailtoHref(): string {
  const query = [`subject=${encodeURIComponent(SUPPORT_MAIL_SUBJECT)}`, `body=${encodeURIComponent(mailBody())}`].join("&");
  return `mailto:${CONTACT_ADDRESS}?${query}`;
}
