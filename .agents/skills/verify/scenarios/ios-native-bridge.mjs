import { request as httpRequest } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { settleMotion } from "./support/motion.mjs";

export const feature = "auth";
export const screens = ["login", "home", "mail"];

const IGNORED_REQUEST_HEADERS = new Set(["accept", "content-type"]);

function credentialKey(value, keys) {
  if (Array.isArray(value)) return value.map((item) => credentialKey(item, keys)).find(Boolean);
  if (value === null || typeof value !== "object") return undefined;
  for (const [key, nested] of Object.entries(value)) {
    if (keys.has(key.toLowerCase())) return key;
    const found = credentialKey(nested, keys);
    if (found) return found;
  }
  return undefined;
}

function secretsOf(token) {
  if (token === null) return [];
  const decoded = decodeURIComponent(token);
  return [token, decoded, decoded.split(".")[0]];
}

function appHeaders(request) {
  return Object.keys(request.headers()).filter((name) => name === "idempotency-key" || name === "authorization" || name.startsWith("x-minori-"));
}

function urlSessionLike(url, { method, headers, body }) {
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest(url, { method, headers }, (incoming) => {
      const chunks = [];
      incoming.on("data", (chunk) => chunks.push(chunk));
      incoming.on("end", () => resolve({ status: incoming.statusCode, headers: new Headers(Object.entries(incoming.headers).flatMap(([name, value]) => (Array.isArray(value) ? value.map((item) => [name, item]) : [[name, String(value)]]))), text: Buffer.concat(chunks).toString("utf8") }));
      incoming.on("error", reject);
    });
    outgoing.on("error", reject);
    outgoing.end(body);
  });
}

function createNativeEmulator(run, contracts) {
  const credentialKeys = new Set(contracts.NATIVE_BRIDGE_CREDENTIAL_KEYS);
  const state = { token: null, lastToken: null, exchanges: [], refused: [], violations: [] };

  const send = async (operation, pathname, search, { headers = {}, body } = {}) => {
    const outgoing = { [contracts.NATIVE_CLIENT_HEADER]: contracts.NATIVE_CLIENT_ID, accept: "application/json", ...headers };
    if (body !== undefined) outgoing["content-type"] = "application/json";
    if (state.token !== null && operation.response !== "session-issue") outgoing.authorization = `Bearer ${state.token}`;
    const { status, headers: received, text } = await urlSessionLike(`${run.apiOrigin}${pathname}${search}`, { method: operation.method, headers: outgoing, body });
    return { response: { status, headers: received }, text };
  };

  const inspect = (operation, response, text) => {
    const label = `${operation.id} ${response.status}`;
    const problems = [];
    if (response.status !== operation.successStatus && !contracts.NATIVE_BRIDGE_ERROR_STATUSES.includes(response.status)) problems.push("表にない status");
    if (!/^application\/json\b/u.test(response.headers.get("content-type") ?? "")) problems.push("JSON でない");
    if (Buffer.byteLength(text) > operation.maxResponseBytes) problems.push(`上限 ${operation.maxResponseBytes} バイトを超えた`);
    if (response.headers.get("set-cookie") !== null) problems.push("set-cookie を返した");
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      problems.push("本文を JSON として読めない");
    }
    const key = parsed === undefined ? undefined : credentialKey(parsed, credentialKeys);
    if (key) problems.push(`資格情報のキー ${key}`);
    const issued = operation.response === "session-issue" ? response.headers.get(contracts.NATIVE_SESSION_TOKEN_HEADER) : null;
    if ([...secretsOf(state.token), ...secretsOf(issued)].some((secret) => text.includes(secret))) problems.push("本文に Token が入っている");
    for (const problem of problems) state.violations.push(`${label}: ${problem}`);
    return { parsed, issued };
  };

  const applySession = (operation, response, parsed, issued) => {
    if (operation.response === "session-issue" && response.status === operation.successStatus) {
      if (issued === null) state.violations.push(`${operation.id}: set-auth-token がない`);
      state.token = issued;
      state.lastToken = issued;
    }
    if (operation.response === "session-end") state.token = null;
    if (operation.response === "session-read" && (response.status === 401 || parsed?.status === "signed_out")) state.token = null;
  };

  const handle = async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const match = contracts.matchNativeBridgeOperation(request.method(), url.pathname, url.searchParams);
    if (match === null) {
      state.refused.push(`${request.method()} ${url.pathname}`);
      await route.abort("failed");
      return;
    }
    const { operation } = match;
    const unlisted = appHeaders(request).filter((name) => !IGNORED_REQUEST_HEADERS.has(name) && !operation.headers.includes(name));
    if (unlisted.length > 0) state.violations.push(`${operation.id}: 表にないヘッダー ${unlisted.join(", ")} を client が付けた（iOS では送る前に止まる）`);
    const body = request.postData() ?? undefined;
    if (operation.body === "none" && body !== undefined) state.violations.push(`${operation.id}: body を付けた（iOS では送る前に止まる）`);
    if (operation.body === "json" && body === undefined) state.violations.push(`${operation.id}: body がない（iOS では送る前に止まる）`);
    const headers = Object.fromEntries(operation.headers.flatMap((name) => (request.headers()[name] === undefined ? [] : [[name, request.headers()[name]]])));
    const { response, text } = await send(operation, url.pathname, url.search, { headers, body: operation.body === "none" ? undefined : body });
    const { parsed, issued } = inspect(operation, response, text);
    applySession(operation, response, parsed, issued);
    state.exchanges.push(`${operation.id} ${response.status}`);
    await route.fulfill({ status: response.status, contentType: "application/json", body: text });
  };

  const sessionAfterSignOut = async () => {
    const operation = contracts.NATIVE_BRIDGE_OPERATIONS.find((candidate) => candidate.id === "auth.getSession");
    state.token = state.lastToken;
    const { response, text } = await send(operation, "/api/auth/get-session", "");
    state.token = null;
    return { status: response.status, body: JSON.parse(text) };
  };

  return { state, handle, sessionAfterSignOut };
}

function tally(entries) {
  const counts = new Map();
  for (const entry of entries) counts.set(entry, (counts.get(entry) ?? 0) + 1);
  return [...counts].map(([entry, count]) => `${entry} × ${count}`);
}

export default async function iosNativeBridge({ page, context, run, step, login, signedInHome, logout, account, note, options, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic` か `launch --ai-env` で起動した run が必要");
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  const contracts = await import(pathToFileURL(path.join(process.cwd(), "packages/contracts/dist/index.js")).href);
  const emulator = createNativeEmulator(run, contracts);
  await context.route(`${run.webOrigin}/api/**`, emulator.handle);

  expect(await login(user) === 200, "Native の経路でのログインが200でない");
  await signedInHome();
  expect((await context.cookies()).every((cookie) => !cookie.name.includes("session")), "Native の経路で Session の Cookie が付いた");
  expect(emulator.state.token !== null, "ログインの応答から Token を受け取れなかった");
  await step("iOS の通信の形（Bearer・操作表）でログインしてホームを表示", { screen: "home" });

  await page.goto("/ai/mail");
  await page.getByRole("heading", { name: "返信の材料を入力", exact: true }).waitFor();
  await page.getByLabel("受信したメール").fill("園庭開放は中止です。振替日は未定です。");
  await page.getByLabel("返信で伝える要点").fill("了解した。振替日が決まってから案内する。");
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("heading", { name: "入力内容を確認しました", exact: true }).waitFor();
  await page.getByRole("button", { name: "返信文面を生成", exact: true }).click();
  await page.getByRole("heading", { name: "生成した返信文面", exact: true }).waitFor({ timeout: 60_000 });
  const editor = page.getByRole("region", { name: "下書きの編集と保存" });
  await editor.getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 30_000 });
  const generated = await page.getByRole("region", { name: "生成した返信文面" }).textContent();
  expect(generated.includes("園庭開放の中止について"), `合成Providerの件名が表示されるはず: ${generated}`);
  const draftBody = editor.getByLabel("本文", { exact: true });
  await draftBody.waitFor();
  const draftText = await draftBody.inputValue();
  expect(draftText.includes("振替日"), `下書きの本文が Native の経路で届いていない: ${draftText}`);
  await settleMotion(page);
  for (const id of ["aiRuns.create 202", "aiRuns.get 200", "drafts.create 201", "drafts.versions 200"]) {
    expect(emulator.state.exchanges.includes(id), `${id} を Native の経路で通していない: ${emulator.state.exchanges.join(", ")}`);
  }
  await step("iOS の通信の形でメール文案を生成し、下書きを保存", { screen: "mail" });

  const subject = editor.getByRole("textbox", { name: "件名", exact: true });
  const editedSubject = `${await subject.inputValue()}（iOS で編集）`;
  const saved = page.waitForResponse((response) => response.request().method() === "PUT" && /^\/api\/v1\/drafts\/[^/]+$/u.test(new URL(response.url()).pathname), { timeout: 30_000 });
  await subject.fill(editedSubject);
  await saved;
  expect(emulator.state.exchanges.includes("drafts.update 200"), `編集の保存（drafts.update）を Native の経路で通していない: ${emulator.state.exchanges.join(", ")}`);
  await editor.getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 30_000 });
  await page.reload();
  const reloaded = page.getByRole("region", { name: "下書きの編集と保存" }).getByRole("textbox", { name: "件名", exact: true });
  await reloaded.waitFor({ timeout: 30_000 });
  expect(await reloaded.inputValue() === editedSubject, `読み込み直した下書きに編集が残っていない: ${await reloaded.inputValue()}`);
  await settleMotion(page);
  await step("iOS の通信の形で下書きの件名を編集して保存し、読み込み直しても残る", { screen: "mail" });

  await logout();
  const after = await emulator.sessionAfterSignOut();
  expect(after.status === 200 && after.body.status === "signed_out", `ログアウトした Token がまだ効く: ${JSON.stringify(after)}`);
  expect(emulator.state.violations.length === 0, `iOS の投影が拒む応答・送る前に止まる要求があった:\n${emulator.state.violations.join("\n")}`);
  note("Native の経路で通した操作（操作 status × 回数）", tally(emulator.state.exchanges));
  note("操作表になく、iOS では送られない呼び出し", emulator.state.refused.length === 0 ? ["なし"] : tally(emulator.state.refused));
  await step("ログアウトでサーバーの Session が消え、応答はすべて iOS の投影を通る", { screen: "login" });
  await context.unroute(`${run.webOrigin}/api/**`, emulator.handle);
}
