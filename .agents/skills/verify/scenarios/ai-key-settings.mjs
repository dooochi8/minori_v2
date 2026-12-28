import { randomUUID } from "node:crypto";

import { AI_KEY_FAILURE_MESSAGES } from "../../../../apps/client/dist/types/app/ai-keys/copy.js";
import { LOCAL_AI_KEYS } from "../../../../scripts/verify-app-ai-keys.mjs";

export const feature = "settings-usage";
export const screens = ["settings", "home"];

const GARDEN = "検証もみじ園";

async function signIn(page, context, login, signedInHome, user, expect) {
  await context.clearCookies();
  expect(await login(user) === 200, `${user.name} のログインに失敗した`);
  await signedInHome();
}

function readEverythingLeft(page, organizationId) {
  return page.evaluate(async (id) => {
    const readStore = (database, name) => new Promise((resolve, reject) => {
      const request = database.transaction(name).objectStore(name).getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const openDatabase = (name) => new Promise((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const databases = {};
    for (const { name } of await indexedDB.databases()) {
      const database = await openDatabase(name);
      databases[name] = {};
      for (const store of database.objectStoreNames) databases[name][store] = await readStore(database, store);
      database.close();
    }
    const fields = [...document.querySelectorAll("input, textarea")].map((field) => field.value);
    const answers = await Promise.all(["/api/v1/organizations", `/api/v1/organizations/${id}/ai-keys`].map(async (path) => (await fetch(path, { cache: "no-store" })).text()));
    return JSON.stringify({ answers, local: { ...localStorage }, session: { ...sessionStorage }, databases, fields, history: history.state, html: document.documentElement.outerHTML });
  }, organizationId);
}

function watchForKeys(page, keys) {
  const seen = [];
  const record = (place, text) => { if (keys.some((key) => text.includes(key))) seen.push(place); };
  page.on("request", (request) => {
    record("要求の URL", request.url());
    if (!new URL(request.url()).pathname.includes("/ai-keys/")) record(`要求の本文 ${new URL(request.url()).pathname}`, request.postData() ?? "");
  });
  page.on("console", (message) => record("コンソール", message.text()));
  page.on("framenavigated", (frame) => record("画面の URL", frame.url()));
  return seen;
}

export default async function aiKeySettings({ page, context, run, step, login, signedInHome, seed, addMember, failAiKey, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const owner = await seed({ verified: true, garden: GARDEN, role: "owner", name: "検証 園長" });
  const admin = await seed({ verified: true, name: "検証 副園長" });
  await addMember(admin, owner.garden, "admin");
  const revoked = `${LOCAL_AI_KEYS.revokedAfterFirstUse}-${randomUUID()}`;
  const seenKeys = watchForKeys(page, [...Object.values(LOCAL_AI_KEYS), revoked]);

  await signIn(page, context, login, signedInHome, owner, expect);
  await page.goto("/settings#ai-keys");
  const card = page.getByRole("region", { name: "AIのAPIキー" });
  const claude = card.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Claude", exact: true }) });
  const gemini = card.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Gemini", exact: true }) });
  const status = (row, label) => row.getByText(label, { exact: true }).waitFor();
  const register = async (row, key) => {
    if (key !== null) await row.getByLabel(/のAPIキー$/u).fill(key);
    await row.getByLabel("minoriのパスワード").fill(owner.password);
    await row.getByRole("button", { name: "確かめて登録する", exact: true }).click();
  };
  const failed = (row, reason) => row.getByRole("alert").getByText(AI_KEY_FAILURE_MESSAGES[reason], { exact: true }).waitFor();

  await status(claude, "未登録");
  await status(gemini, "未登録");
  expect(await page.evaluate(() => document.activeElement?.id) === "ai-keys-title", "#ai-keys で開いたら見出しへフォーカスする");
  await step("settings › 見出し「AIのAPIキー」（園長、どちらも未登録）", { screen: "settings" });

  await claude.getByRole("button", { name: "Claudeのキーを登録する", exact: true }).click();
  const keyField = claude.getByLabel("ClaudeのAPIキー", { exact: true });
  expect(await keyField.evaluate((field) => field === document.activeElement && getComputedStyle(field).webkitTextSecurity === "disc" && field.name === ""), "キーの欄は伏せ字で、名前を持たず、開いたらフォーカスする");
  await step("settings › ボタン「Claudeのキーを登録する」（取り方と料金の案内、伏せ字の欄）", { screen: "settings" });

  await register(claude, LOCAL_AI_KEYS.rejected);
  await failed(claude, "AI_KEY_REJECTED");
  expect(await keyField.inputValue() === "", "拒否されたキーは欄に残さない");
  await step("settings › AI事業者に拒否されるキー → 登録は変わらず、欄を空にする", { screen: "settings" });

  await register(claude, LOCAL_AI_KEYS.unreachable);
  await failed(claude, "AI_KEY_UNCONFIRMED");
  expect(await keyField.inputValue() === LOCAL_AI_KEYS.unreachable, "確かめられないときは、同じキーで試し直せる");
  await step("settings › AI事業者に確かめられない → 登録は変わらず、キーを残してパスワードだけ入れ直す", { screen: "settings" });

  await register(claude, revoked);
  await status(claude, "使えます");
  await claude.getByText(owner.name, { exact: true }).waitFor();
  await step("settings › 確かめられたキー → 「使えます」、登録した日時と人", { screen: "settings" });

  await gemini.getByRole("button", { name: "Geminiのキーを登録する", exact: true }).click();
  await register(gemini, LOCAL_AI_KEYS.confirmed);
  await failed(gemini, "AI_KEY_PAID_CONFIRMATION_REQUIRED");
  await step("settings › Gemini は「請求先を設定した有料のキー」のチェックがないと登録しない", { screen: "settings" });
  await gemini.getByRole("checkbox", { name: /^請求先を設定した有料のキーです/u }).check();
  await gemini.getByRole("button", { name: "確かめて登録する", exact: true }).click();
  await status(gemini, "使えます");

  await claude.getByRole("button", { name: "確かめ直す", exact: true }).click();
  await status(claude, "要確認");
  await claude.getByText("AI事業者がこのキーを受け付けませんでした。", { exact: false }).waitFor();
  await step("settings › ボタン「確かめ直す」（事業者側で無効になったキーは「要確認」）", { screen: "settings" });

  await claude.getByRole("button", { name: "差し替える", exact: true }).click();
  await register(claude, LOCAL_AI_KEYS.replacement);
  await status(claude, "使えます");
  await step("settings › ボタン「差し替える」→ 新しいキーで「使えます」に戻る", { screen: "settings" });

  await failAiKey(owner.garden, "google", { kind: "billing_blocked", status: "usable" });
  await page.goto("/");
  const homeNotice = page.getByText("Geminiが、AI事業者側の支払いや権限の理由で直近の生成を断りました。", { exact: false });
  await homeNotice.waitFor();
  await step("home › 支払いの理由で断られた後、園長に知らせる", { screen: "home", fullPage: false });
  await page.getByRole("link", { name: "AIの設定を開く", exact: true }).click();
  await gemini.getByText("支払いか利用額の上限の理由で、AI事業者が生成を断りました。", { exact: false }).waitFor();
  expect(await page.evaluate(() => document.activeElement?.id) === "ai-keys-title", "ホームの入口から開いても見出しへフォーカスする");
  await gemini.getByRole("button", { name: "確かめ直す", exact: true }).click();
  await gemini.getByText("Geminiのキーを確かめました。いまも使えます。", { exact: true }).waitFor();
  await gemini.getByText("この知らせは、次に生成できるまで残ります。", { exact: false }).waitFor();
  await step("settings › 確かめ直して使えても、最後の失敗は次に生成できるまで残す", { screen: "settings" });

  await gemini.getByRole("button", { name: "削除する", exact: true }).click();
  await gemini.getByText("すぐに消え、元に戻せません。", { exact: false }).waitFor();
  await step("settings › ボタン「削除する」（元に戻せないことと、使えなくなる App）", { screen: "settings" });
  await gemini.getByLabel("minoriのパスワード").fill("wrong-password-0000");
  await gemini.getByRole("button", { name: "キーを削除する", exact: true }).click();
  await failed(gemini, "REAUTHENTICATION_FAILED");
  await gemini.getByLabel("minoriのパスワード").fill(owner.password);
  await gemini.getByRole("button", { name: "キーを削除する", exact: true }).click();
  await status(gemini, "未登録");
  await step("settings › パスワードを確かめて削除 → 「未登録」、事業者側でも無効にする案内", { screen: "settings" });

  const everything = await readEverythingLeft(page, owner.garden.organizationId);
  const left = [...Object.values(LOCAL_AI_KEYS), revoked, owner.password].filter((secret) => everything.includes(secret));
  expect(left.length === 0, `入力した値が画面・端末の保存先・読み直した応答に ${left.length} 種類残っている`);
  expect(seenKeys.length === 0, `キーが登録の要求の本文以外に出た: ${seenKeys.join("、")}`);

  await signIn(page, context, login, signedInHome, admin, expect);
  await page.goto("/settings#ai-keys");
  await status(claude, "使えます");
  expect(await card.getByRole("listitem").getByRole("button").count() === 0, "副管理者には操作を出さない");
  await card.getByText("キーを登録・変更できるのは園長（管理者）だけです。", { exact: true }).waitFor();
  await step("settings › 副管理者には状態だけ", { screen: "settings" });
}
