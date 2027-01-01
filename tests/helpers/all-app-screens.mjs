import { APPS, EHON, GEKI, YOUROKU, button, contracts, press, submitForm } from "./text-compose-screen.mjs";

const { default: Mail } = await import("../../apps/client/dist/types/app/routes/mail.js");
const { default: Nurie } = await import("../../apps/client/dist/types/app/routes/nurie.js");
const { default: Illust } = await import("../../apps/client/dist/types/app/routes/illust.js");

const fieldApps = Object.values(APPS).filter(({ featureId }) => featureId !== "youroku").map((app) => [app.featureId, app]);

export const ALL_APPS = {
  ...Object.fromEntries(fieldApps),
  geki: GEKI,
  ehon: EHON,
  mail: {
    Screen: Mail, featureId: "mail", generated: contracts.MAIL_REPLY_FIXTURES[0].draft,
    inputs: { "mail-original-email": "園庭開放は中止です。", "mail-reply-points": "了解した。" }, generate: "返信文面を生成",
  },
  youroku: {
    ...YOUROKU, inputs: { "youroku-grade": "年長", "youroku-episode": "積み木で長い道を作った。" }, generate: "指導要録を生成", pressed: true,
  },
  nurie: {
    Screen: Nurie, featureId: "nurie", generated: {}, inputs: { "nurie-theme": "ぞう", "nurie-target-age": "3〜4歳" }, generate: "ぬりえを生成",
  },
  illust: {
    Screen: Illust, featureId: "illust", generated: {}, inputs: { "illust-content": "園庭の大きな木", "illust-style": "やわらかい水彩" }, generate: "イラストを生成",
  },
};

export const generate = ({ container }, app) => app.pressed ? press(button(container, app.generate)) : submitForm(container);
