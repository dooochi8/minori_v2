import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { pressDisabled } from "../.agents/skills/verify/scenarios/support/press.mjs";
import { withNewTab, withOpenedTab } from "../.agents/skills/verify/scenarios/support/tabs.mjs";
import { SCENARIO_D1_HELPER_NAMES, repositoryRoot, scenariosDirectory } from "../scripts/verify-app.mjs";

const MOTION_SUPPORT = `${scenariosDirectory}/support/motion.mjs`;
const TABS_SUPPORT = `${scenariosDirectory}/support/tabs.mjs`;
const TIME_OWNERS = [`${scenariosDirectory}/support/frame-watch.mjs`];
const FRAME_WATCH = TIME_OWNERS[0];
const PRESS_SUPPORT = `${scenariosDirectory}/support/press.mjs`;
const COORDINATE_PRESSES = [
  { file: `${scenariosDirectory}/launch-intro.mjs`, line: "await page.mouse.down();" },
  { file: `${scenariosDirectory}/launch-intro.mjs`, line: "await page.mouse.up();" },
  { file: `${scenariosDirectory}/launch-intro.mjs`, line: "await page.mouse.click(size.width / 2, size.height * 0.75);" },
  { file: `${scenariosDirectory}/screen-transition.mjs`, line: "await page.mouse.click(card.x + card.width / 2, card.y + card.height / 2);", times: 2 },
];
const MOTION_RECORDERS = [
  { file: `${scenariosDirectory}/support/still-on-load.mjs`, line: "for (const animation of element.getAnimations({ subtree: true })) {" },
  { file: `${scenariosDirectory}/shell-navigation-pill.mjs`, line: "record.animations = pill.getAnimations().map((animation) => {" },
  { file: `${scenariosDirectory}/compose-motion.mjs`, line: "const lengths = target.getAnimations({ subtree: true }).map((animation) => animation.effect.getComputedTiming().endTime);" },
  { file: `${scenariosDirectory}/screen-transition.mjs`, line: "window.__transitionPieces = () => document.getAnimations()" },
];
const WALK_SCENARIO = `${scenariosDirectory}/explore/ui-random-walk.mjs`;

const rules = [
  {
    id: "animation-finished-reject",
    pattern: /\.finished\b(?!\s*\.catch)/u,
    files: (file) => file.startsWith(`${scenariosDirectory}/`) && file !== MOTION_SUPPORT,
    message: "シナリオで Animation.finished を直接待たない。取り消されたアニメーションの finished は AbortError で reject する。落ち着きは support/motion.mjs の settleMotion で待つ（HIRANO-762）",
    bad: ["page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));", "await pill.getAnimations()[0].finished;"],
    good: ["await settleMotion(page);", "animation.finished.catch(() => undefined)", "for (const animation of element.getAnimations()) animation.finish();"],
  },
  {
    id: "unawaited-drive-seed",
    pattern: new RegExp(`(?<![\\w.]|await |return |function )\\b(?:${[...SCENARIO_D1_HELPER_NAMES, "watchApi", "changeAfterAnswers"].join("|")})\\(`, "u"),
    files: (file) => file.startsWith(`${scenariosDirectory}/`),
    message: `${SCENARIO_D1_HELPER_NAMES.join("・")} は API の D1 窓口へ送る Promise を返す。await しないと seed が終わる前に画面操作が始まる（HIRANO-762）。support/api-requests.mjs の watchApi と changeAfterAnswers も、await しないと要求を数える前や変える前に次の操作へ進む（HIRANO-846）`,
    bad: ["  addMember(staff, owner.garden, \"member\");", "const joined = joinGarden(user, { garden: \"園\" });", "const rows = feedbackRows(author).find((row) => row.ok);", "  expireInvitations(late, owner.garden);", "expireTermsConsent(owner);", "  changeAfterAnswers(expireSessions, user);", "  const changeAfterAnswers = watchApi(context);"],
    good: ["  await addMember(staff, owner.garden, \"member\");", "const rows = (await feedbackRows(author)).find((row) => row.ok);", "async function signIn({ addMember, grantOperator }) {", "  await expireInvitations(late, owner.garden);", "  await changeAfterAnswers(expireSessions, user);", "  const changeAfterAnswers = await watchApi(context);", "export async function watchApi(context) {", "  return async function changeAfterAnswers(change, ...args) {"],
  },
  {
    id: "mutates-before-load",
    pattern: /\b(?:expireSessions|expireTermsConsent)\s*\(/u,
    files: (file) => file.startsWith(`${scenariosDirectory}/`),
    message: "シナリオで expireSessions・expireTermsConsent を直接呼ばない。画面の読み込みが残っていると、変えた後に API へ届いた要求が Session の行を消したり、画面を先に移したりして、たまに落ちる。最初の画面の前に support/api-requests.mjs の watchApi で changeAfterAnswers を作り、await changeAfterAnswers(expireSessions, 利用者) で、残っている応答が返ってから変える（HIRANO-846）",
    bad: ["  await expireSessions(user);", "await expireTermsConsent(owner);", "  await changeAfterAnswers(() => expireSessions(user));", "await helpers.expireSessions(user);"],
    good: ["  await changeAfterAnswers(expireSessions, user);", "await changeAfterAnswers(expireTermsConsent, owner);", "export default async function usage({ seed, expireTermsConsent, expect }) {", "  await expireInvitations(late, owner.garden);"],
  },
  {
    id: "cross-process-sqlite-write",
    pattern: /["']d1["']\s*,\s*["']execute["']/u,
    files: (file) => file.startsWith(`${scenariosDirectory}/`) || /^scripts\/(?:verify-app|drive-)[\w-]*\.mjs$/u.test(file),
    message: "drive は wrangler d1 execute を別プロセスで動かさない。起動中の API と同じローカル SQLite を書くと SQLITE_BUSY で落ちる。D1 は executeLocalD1（scripts/verify-app-d1.mjs）で API の窓口から触る（HIRANO-762）",
    bad: ["wranglerCommand([\"d1\", \"execute\", DATABASE_NAME, \"--local\"])", "spawnSync(node, [wrangler, 'd1', 'execute'])"],
    good: ["wranglerCommand([\"d1\", \"migrations\", \"apply\", DATABASE_NAME])", "await executeLocalD1(run, [AUTH_RATE_LIMIT_RESET]);"],
  },
  {
    id: "unclosed-extra-tab",
    pattern: /\bnewPage\b|\b(?:waitForEvent|on|once)\(\s*["'`](?:page|popup)["'`]/u,
    files: (file) => file.startsWith(`${scenariosDirectory}/`) && file !== TABS_SUPPORT,
    message: "シナリオで別のタブを直接開いたり待ったりしない。途中で失敗すると、そのタブを閉じる行まで届かない。support/tabs.mjs の withNewTab（自分で開く）か withOpenedTab（リンクなどで開く）を使う（HIRANO-823）",
    bad: ["  const otherTab = await page.context().newPage();", "await context[\"newPage\"]();", "const { newPage } = context;", "    const opened = context.waitForEvent(\"page\");", "const popup = page.waitForEvent('popup');", "context.on(\"page\", (tab) => tabs.push(tab));", "page.once(\"popup\", remember);"],
    good: ["  await withNewTab(page.context(), async (otherTab) => {", "    await withOpenedTab(context, () => link.click(), async (legalPage) => {", "const download = page.waitForEvent(\"download\");", "page.on(\"response\", remember);", "await renewPageTitle(page);"],
  },
  {
    id: "own-time-window",
    pattern: /\b(?:requestAnimationFrame|waitForTimeout|setTimeout|setInterval|timers\/promises|sleep\.mjs|scheduler)\b|\bperformance\b(?!\??\.(?!now\b)\w)/u,
    files: (file) => file.startsWith(`${scenariosDirectory}/`) && !TIME_OWNERS.includes(file),
    message: "シナリオで時間を自前で数えない。操作を始めた時点から数えると、反映が遅い機械では見る前に時間が終わる。support/frame-watch.mjs の runAndArm で、操作の反映の後から数える。runAndArm は watchEachFrame が中で呼ぶ。シナリオからは直接呼ばず、次の入口を使う。入口は、フレームごとに見る watchEachFrame、時間がたつのを待つ letTimePassAfter、描き直しを待つ nextFrames、読み込みから記録する recordFramesFromLoad。サーバーの制限が明けるのは support/server-limit.mjs の waitOutServerLimit で待つ。画面が変わるのを待つだけなら、その状態を waitForFunction か locator の waitFor で待つ。応答を遅らせるなら、page.route で止めて確かめてから放す（HIRANO-910）",
    bad: [
      "      else requestAnimationFrame(sample);",
      "const { requestAnimationFrame: next } = window;",
      "    const startedAt = performance.now();",
      "const at = performance?.now();",
      "const at = performance[\"now\"]();",
      "const { now } = performance;",
      "const { performance: clock } = window;",
      "  await page.waitForTimeout(900);",
      "  await page[\"waitForTimeout\"](wait);",
      "const { waitForTimeout } = page;",
      "await page.evaluate((ms) => new Promise((resolve) => setTimeout(resolve, ms)), 300);",
      "const timer = window.setInterval(look, 50);",
      "import { setTimeout as sleep } from \"node:timers/promises\";",
      "import { scheduler } from \"node:timers\";",
      "import { sleep } from \"../../../../scripts/sleep.mjs\";",
    ],
    good: [
      "  await letTimePassAfter(page, HOLD_MS, () => touchStart());",
      "  await waitOutServerLimit(page, signInWait * 1_000);",
      "await page.waitForFunction(() => window.ready, null, { timeout: 2_000 });",
      "const startedAt = Date.now();",
      "const entries = performance.getEntriesByType(\"resource\");",
      "const origin = performance?.timeOrigin;",
      "queueMicrotask(() => { throw new TypeError(text); });",
    ],
  },
  {
    id: "with-time-limit-owner",
    pattern: /\bwithTimeLimit\b/u,
    files: (file) => file.startsWith(`${scenariosDirectory}/`) && file !== FRAME_WATCH && file !== WALK_SCENARIO,
    message: "withTimeLimit は呼んだ時点から数える上限なので、explore/ui-random-walk.mjs の通信待ち以外では使わない。決めた長さの待ちは support/frame-watch.mjs の letTimePass か letTimePassAfter を使う（HIRANO-930）",
    bad: ["await withTimeLimit(300, new Promise(() => {}), \"x\").catch(() => undefined);", "const { withTimeLimit: limit } = frameWatch;"],
    good: ["await letTimePass(page, 300);", "await letTimePassAfter(page, HOLD_MS, () => touchStart());", "await waitOutServerLimit(page, signInWait * 1_000);"],
  },
  {
    id: "unheld-animation-read",
    pattern: /\bgetAnimations\b/u,
    files: (file) => file.startsWith(`${scenariosDirectory}/`) && file !== MOTION_SUPPORT,
    allowed: MOTION_RECORDERS,
    message: "シナリオで getAnimations を直接読まない。画面に出るのを待ってから読むと、遅い機械では動きが先に終わり、一覧が空になって落ちる。動かないことの確認は、終わった動きを見逃して通る。support/motion.mjs の whileMotionHeld で再生を止め、渡される held の中で操作して held.animationsOf（一覧）と held.pauseMidway（途中で止める）で読む（HIRANO-968）",
    bad: [
      "  return locator.evaluate((element) => element.getAnimations().length);",
      "    const sliding = document.getAnimations()",
      "const { getAnimations } = Element.prototype;",
      "await pill.evaluate((element) => element[\"getAnimations\"]({ subtree: true }));",
    ],
    good: [
      "const arriving = await held.animationsOf(row);",
      "const resumePaused = await held.pauseMidway(row, MIDWAY);",
      "await settleMotion(page);",
    ],
  },
  {
    id: "heading-without-level",
    pattern: /\bgetByRole\(\s*["'`]heading["'`]\s*,\s*\{(?![^}]*\blevel\b)[^}]*\bname:\s*[\w$.?[\]]*\bheading\b/u,
    files: (file) => file.startsWith(`${scenariosDirectory}/`),
    message: "画面の一覧や引数の heading で見出しを探すときは、level も書く。ページの見出し（h1）と同じ名前の見出し（h2）があとから出る画面では、出た後に探すと2つ見つかって落ちる（HIRANO-965）",
    bad: [
      "    await page.getByRole(\"heading\", { name: entry.heading, exact: true }).waitFor();",
      "  await page.getByRole('heading', { exact: true, name: heading }).waitFor();",
      "const title = page.getByRole(\"heading\", { name: app.copy.heading });",
      "const first = page.getByRole(\"heading\", { name: ENTRIES[0]?.heading, exact: true });",
    ],
    good: [
      "    await page.getByRole(\"heading\", { level: 1, name: entry.heading, exact: true }).waitFor();",
      "  await page.getByRole(\"heading\", { name: heading, exact: true, level: 2 }).waitFor();",
      "  await page.getByRole(\"heading\", { name: target.inputHeading, exact: true }).waitFor();",
      "  await page.getByRole(\"heading\", { name: \"返信の材料を入力\", exact: true }).waitFor();",
    ],
  },
  {
    id: "press-before-enabled",
    pattern: /\bmouse\b(?:\??\.|\[\s*["'`])(?:down|up|click|dblclick)\b|\}\s*=\s*[\w.]*\bmouse\b|\btouchscreen\b|\b(?:click|dblclick|tap|check|uncheck|setChecked|hover)\([^)]*["']?\bforce["']?:\s*true\b|\bdispatchEvent\(\s*(?:new \w+\(\s*)?["'`](?:click|mousedown|pointerdown)["'`]/u,
    files: (file) => file.startsWith(`${scenariosDirectory}/`) && file !== PRESS_SUPPORT,
    allowed: COORDINATE_PRESSES,
    message: "シナリオのボタンを、座標・force・dispatchEvent で押さない。押せる状態になるのを待たないので、前の操作の保存が遅いと無効のボタンを押し、何も起きずに次の待ちで落ちる。押せるボタンは locator.click() で押す。キーボードの locator.press() も待たないので、前の操作の完了を待ってから押す。無効のボタンを押しても何も起きないことは support/press.mjs の pressDisabled、押している間の見た目は expectPress で確かめる（HIRANO-979）",
    bad: [
      "  await page.mouse.down();",
      "  await page.mouse.click(box.x, box.y);",
      "const { mouse } = page; await mouse.up();",
      "  await page.mouse[\"down\"]();",
      "const { down } = page.mouse;",
      "  await page.touchscreen.tap(x, y);",
      "  await button.click({ \"force\": true });",
      "  await button.evaluate((element) => element.dispatchEvent(new MouseEvent(\"click\", { bubbles: true })));",
      "    await button.click({ force: true });",
      "  await button.dispatchEvent(\"click\");",
    ],
    good: [
      "  await copy.click();",
      "  await page.mouse.move(0, 0);",
      "  await pressDisabled({ page, expect }, generate, \"確認前の「返信文面を生成」\");",
      "  await rm(directory, { recursive: true, force: true });",
      "window.dispatchEvent(new Event(\"resize\"));",
    ],
  },
];

async function filesUnder(directory) {
  const entries = await readdir(path.join(repositoryRoot, directory), { withFileTypes: true });
  const nested = await Promise.all(entries.map((entry) => {
    const relative = `${directory}/${entry.name}`;
    if (entry.isDirectory()) return filesUnder(relative);
    return entry.name.endsWith(".mjs") ? [relative] : [];
  }));
  return nested.flat();
}

function violations(rule, file, source) {
  const allowed = new Set((rule.allowed ?? []).filter((entry) => entry.file === file).map((entry) => entry.line));
  return source.split("\n").flatMap((line, index) => (rule.pattern.test(line) && !allowed.has(line.trim()) ? [`${file}:${index + 1}: ${line.trim()}`] : []));
}

for (const rule of rules) {
  test(`drive の検査 ${rule.id} は悪例を止め、良例を通す`, () => {
    for (const line of rule.bad) assert.equal(rule.pattern.test(line), true, `悪例を見逃した: ${line}`);
    for (const line of rule.good) assert.equal(rule.pattern.test(line), false, `良例を止めた: ${line}`);
  });

  test(`drive の検査 ${rule.id}：${rule.message}`, async () => {
    const files = [...await filesUnder(scenariosDirectory), ...await filesUnder("scripts")].filter(rule.files);
    assert.ok(files.length > 0, "検査の対象が0件");
    const found = (await Promise.all(files.map(async (file) => violations(rule, file, await readFile(path.join(repositoryRoot, file), "utf8"))))).flat();
    assert.deepEqual(found, []);
  });
}

test("own-time-window が見逃すと分かっている書き方：Date.now のループ、ほかの時計、操作の delay、短い時間切れの握りつぶし", () => {
  const { pattern } = rules.find(({ id }) => id === "own-time-window");
  for (const line of [
    "while (Date.now() - startedAt < 300) await look();",
    "const at = document.timeline.currentTime;",
    "element.addEventListener(\"click\", ({ timeStamp }) => { at = timeStamp; });",
    "await button.click({ delay: 300 });",
    "await dialog.waitFor({ timeout: 300 }).catch(() => undefined);",
  ]) assert.equal(pattern.test(line), false, line);
});

test("unheld-animation-read が見逃すと分かっている書き方：操作を外で済ませてから held で読む、除いた行の記録を止めずに読む、getAnimations を使わずに消える画面を読む", () => {
  const { pattern } = rules.find(({ id }) => id === "unheld-animation-read");
  for (const line of [
    "const arriving = await whileMotionHeld(page, (held) => held.animationsOf(alreadyArrivedRow));",
    "const pieces = await page.evaluate(() => window.__transitionPieces());",
    "const bloom = await page.locator(\".launch-intro__bloom\").evaluate((element) => getComputedStyle(element).display);",
  ]) assert.equal(pattern.test(line), false, line);
});

test("heading-without-level が見逃すと分かっている書き方：文字列の直書き、heading 以外の名前、行をまたぐ呼び出し", () => {
  const { pattern } = rules.find(({ id }) => id === "heading-without-level");
  for (const line of [
    "await page.getByRole(\"heading\", { name: \"絵本を探す\", exact: true }).waitFor();",
    "await page.getByRole(\"heading\", { name: target.title, exact: true }).waitFor();",
    "await page.getByRole(\"heading\", { name, exact: true }).waitFor();",
    "  name: entry.heading,",
  ]) assert.equal(pattern.test(line), false, line);
});

test("mutates-before-load が見逃すと分かっている書き方：別名、省略可能な呼び出し、call、かっこや添字、別の関数へ渡す形", () => {
  const { pattern } = rules.find(({ id }) => id === "mutates-before-load");
  for (const line of [
    "const late = expireSessions;",
    "await expireSessions?.(user);",
    "await expireSessions.call(null, user);",
    "await (expireSessions)(user);",
    'await helpers["expireSessions"](user);',
    "await change(expireSessions, user);",
  ]) assert.equal(pattern.test(line), false, line);
});

for (const { id, allowed } of rules.filter((rule) => rule.allowed !== undefined)) {
  test(`${id} が除く行は、一覧に書いた回数だけそのファイルにある`, async () => {
    for (const { file, line, times = 1 } of allowed) {
      const lines = (await readFile(path.join(repositoryRoot, file), "utf8")).split("\n").filter((found) => found.trim() === line);
      assert.equal(lines.length, times, `${file} に「${line}」が ${lines.length} 行ある。一覧と合わせる`);
    }
  });
}

for (const { id, owners } of [{ id: "own-time-window", owners: TIME_OWNERS }, { id: "press-before-enabled", owners: [PRESS_SUPPORT] }]) {
  test(`${id} がファイルごと除くのは、実際にその書き方をしているファイルだけ`, async () => {
    const { pattern } = rules.find((rule) => rule.id === id);
    for (const file of owners) assert.match(await readFile(path.join(repositoryRoot, file), "utf8"), pattern, `${file} はもうこの書き方をしていない。一覧から外す`);
  });
}

test("own-time-window の失敗文言は runAndArm で操作の反映の後から数えると案内する", () => {
  const { message } = rules.find(({ id }) => id === "own-time-window");
  assert.equal(message.includes("support/frame-watch.mjs の runAndArm で、操作の反映の後から数える"), true, message);
});

test("own-time-window は still-on-load・server-limit・ui-random-walk を検査し、frame-watch だけを外す", () => {
  const { files } = rules.find(({ id }) => id === "own-time-window");
  for (const file of ["support/still-on-load.mjs", "support/server-limit.mjs", "explore/ui-random-walk.mjs"]) {
    assert.equal(files(`${scenariosDirectory}/${file}`), true, `${file} が検査の対象になっていない`);
  }
  assert.equal(files(`${scenariosDirectory}/support/frame-watch.mjs`), false, "frame-watch.mjs まで検査している");
});

test("press-before-enabled が見逃すと分かっている書き方：画面の中から押す、CDP で押す、変数や複数行で渡す force、前の引数にかっこがある force、mouse の別名、キーボードで押す、前の操作の完了を確かめずに次を押す", () => {
  const { pattern } = rules.find(({ id }) => id === "press-before-enabled");
  for (const line of [
    "await button.evaluate((element) => element.click());",
    "await session.send(\"Input.dispatchMouseEvent\", { type: \"mousePressed\", x, y });",
    "await button.click({ force });",
    "await button.click({ position: at(box), force: true });",
    "const pointer = page.mouse; await pointer.down();",
    "  force: true,",
    "await share.press(\"Enter\");",
    "await keep.click(); await copy.click();",
  ]) assert.equal(pattern.test(line), false, line);
});

function fakeButton({ disabled, covered = false }) {
  const pressed = [];
  const element = Object.assign(new EventTarget(), { matches: (selector) => selector === ":disabled" && disabled, scrollIntoView: () => undefined });
  const handleOf = (value) => ({ evaluate: async (read, input) => read(value, input), evaluateHandle: async (read, input) => handleOf(read(value, input)), dispose: async () => undefined });
  const button = { ...handleOf(element), elementHandle: async () => handleOf(element), boundingBox: async () => ({ x: 10, y: 20, width: 100, height: 40 }) };
  const click = async (x, y) => {
    pressed.push([x, y]);
    if (!covered) element.dispatchEvent(new Event("pointerdown"));
  };
  const expect = (condition, message) => { if (!condition) throw new Error(message); };
  return { tools: { page: { mouse: { click } }, expect }, button, pressed };
}

test("pressDisabled は無効のボタンの真ん中を押し、無効でないときは押さず、覆われて届かないときは失敗する", async () => {
  const disabled = fakeButton({ disabled: true });
  await pressDisabled(disabled.tools, disabled.button, "生成");
  assert.deepEqual(disabled.pressed, [[60, 40]]);

  const enabled = fakeButton({ disabled: false });
  await assert.rejects(pressDisabled(enabled.tools, enabled.button, "生成"), /生成 が無効になっていない/u);
  assert.deepEqual(enabled.pressed, []);

  const covered = fakeButton({ disabled: true, covered: true });
  await assert.rejects(pressDisabled(covered.tools, covered.button, "生成"), /別の要素に覆われていて届かなかった/u);
});

function fakeTab({ closeFails = false } = {}) {
  const closed = [];
  return { closed, goto: async (url) => { closed.push(url); }, close: async () => { closed.push("close"); if (closeFails) throw new Error("閉じるときの失敗"); } };
}

const openers = [
  { name: "withNewTab", leaves: ["about:blank", "close"], run: (tab, work) => withNewTab({ newPage: async () => tab }, work) },
  { name: "withOpenedTab", leaves: ["close"], run: (tab, work) => withOpenedTab({ waitForEvent: async (event) => (event === "page" ? tab : null) }, async () => undefined, work) },
];

for (const { name, leaves, run } of openers) {
  test(`${name} は使い終わりでも途中の失敗でもタブを1回閉じ、結果と最初の失敗を渡す`, async () => {
    const done = fakeTab();
    assert.equal(await run(done, async (tab) => (tab === done ? "結果" : "別のタブ")), "結果");
    assert.deepEqual(done.closed, leaves);

    const failed = fakeTab({ closeFails: true });
    await assert.rejects(run(failed, async () => { throw new Error("途中の失敗"); }), /途中の失敗/u);
    assert.deepEqual(failed.closed, ["close"]);

    await assert.rejects(run(fakeTab({ closeFails: true }), async () => "結果"), /閉じるときの失敗/u);
  });
}
