import { appendFileSync, existsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

import { messageResponse } from "../../scripts/core6-eval/manual-trial/fake.mjs";

const { MANUAL_TRIAL_CALLS: callsFile, MANUAL_TRIAL_LOSE_CALL: lostCall, MANUAL_TRIAL_HOLD_UNTIL: releaseFile } = process.env;
let calls = 0;

function replyTo(content) {
  if (Array.isArray(content)) return { pages: content.slice(0, -1).map((_, index) => ({ number: index + 1, text: "読み取った文字" })) };
  return content.includes("言い換えて") ? { words: ["確認"] } : { found: false, sentences: [] };
}

globalThis.fetch = async (url, init) => {
  calls += 1;
  const [{ content }] = JSON.parse(init.body).messages;
  appendFileSync(callsFile, `${JSON.stringify({ url: String(url), key: new Headers(init.headers).get("x-api-key") })}\n`);
  while (releaseFile !== undefined && !existsSync(releaseFile)) await delay(20);
  if (calls === Number(lostCall)) throw new TypeError("接続が切れた");
  return messageResponse(replyTo(content), 100);
};
