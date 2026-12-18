import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import {
  WALK_ROLE_NAMES,
  consoleProblem,
  distinctProblems,
  failureDisplayTexts,
  linkTargets,
  parseWalkOptions,
  randomWalk,
  renderWalk,
  screenMatcher,
  uiProblem,
} from "../support/random-walk.mjs";

export const feature = "home-shell";
export const screens = [];

const GARDEN = "検証さんぽ園";
const FEATURE_MAP = new URL("../../../../../docs/harness/feature-map.json", import.meta.url);
const QUIET_LIMIT_MS = 10_000;
const QUIET_WINDOW_MS = 500;

function within(milliseconds, promise, message) {
  let timer;
  const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), milliseconds); });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

function trackRequests(page) {
  const pending = new Set();
  const waiters = [];
  let started = 0;
  const finish = (request) => {
    pending.delete(request);
    if (pending.size === 0) for (const resolve of waiters.splice(0)) resolve();
  };
  const startsNewDocument = (request) => request.isNavigationRequest() && request.frame() === page.mainFrame();
  page.on("request", (request) => {
    if (startsNewDocument(request)) pending.clear();
    pending.add(request);
    started += 1;
  });
  page.on("requestfinished", finish);
  page.on("requestfailed", finish);
  const idle = () => (pending.size === 0 ? Promise.resolve() : new Promise((resolve) => { waiters.push(resolve); }));
  const pendingPaths = () => [...pending].map((request) => new URL(request.url()).pathname).join("、");
  return async function quiet() {
    const startedAt = Date.now();
    const remaining = () => Math.max(1, QUIET_LIMIT_MS - (Date.now() - startedAt));
    for (;;) {
      await within(remaining(), idle(), `通信が ${QUIET_LIMIT_MS / 1000} 秒以内に終わらない: ${pendingPaths()}`);
      const startedBefore = started;
      await sleep(QUIET_WINDOW_MS);
      await page.waitForFunction(() => document.querySelector('[aria-busy="true"]') === null, null, { timeout: remaining() });
      if (pending.size === 0 && started === startedBefore) return;
      if (remaining() <= 1) throw new Error(`通信が ${QUIET_LIMIT_MS / 1000} 秒以内に落ち着かない: ${pendingPaths()}`);
    }
  };
}

function collectProblems(page, screenOf) {
  const problems = [];
  const screenNow = () => screenOf(new URL(page.url()).pathname);
  page.on("console", (message) => {
    const problem = consoleProblem(message.type(), message.text(), screenNow());
    if (problem !== null) problems.push(problem);
  });
  page.on("pageerror", (error) => { problems.push(uiProblem("uncaught", screenNow(), error.message)); });
  page.on("response", (response) => {
    if (response.status() >= 500) problems.push(uiProblem("5xx", screenNow(), `${response.status()} ${new URL(response.url()).pathname}`));
  });
  return function drainProblems() {
    return problems.splice(0);
  };
}

function visibleLinks(page) {
  return page.getByRole("link").filter({ visible: true });
}

function describeAnchors(anchors) {
  const approximateName = (anchor) => {
    const label = anchor.getAttribute("aria-label");
    if (label !== null) return label;
    const copy = anchor.cloneNode(true);
    for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
    return copy.textContent ?? "";
  };
  return anchors.map((anchor, index) => ({
    index,
    url: anchor.href,
    name: approximateName(anchor).trim().replace(/\s+/gu, " "),
    newWindow: anchor.target !== "" && anchor.target !== "_self",
    download: anchor.hasAttribute("download"),
  }));
}

async function linkCandidates(page) {
  return linkTargets(await visibleLinks(page).evaluateAll(describeAnchors), new URL(page.url()));
}

async function failureDisplays(page) {
  const elements = await page.evaluate(() => [...document.querySelectorAll("[class]")].map((element) => ({
    classes: [...element.classList],
    visible: element.checkVisibility(),
    text: (element.textContent ?? "").trim().replace(/\s+/gu, " ").slice(0, 80),
    insideAlert: element.closest('[role="alert"]') !== null,
    containsAlert: element.querySelector('[role="alert"]') !== null,
  })));
  return failureDisplayTexts(elements);
}

async function signInAs({ page, seed, addMember, login, signedInHome, expect }, role) {
  const owner = await seed({ verified: true, garden: GARDEN, role: "owner", name: `検証 ${WALK_ROLE_NAMES.owner}` });
  const user = role === "owner" ? owner : await seed({ verified: true, name: `検証 ${WALK_ROLE_NAMES[role]}` });
  if (user !== owner) await addMember(user, owner.garden, role);
  expect(await login(user) === 200, `${role} のログインに失敗した`);
  await signedInHome();
  await page.getByRole("region", { name: "所属する園" }).getByText(GARDEN).waitFor();
}

function problemLines(problems) {
  return problems.map((problem) => `${problem.token}: ${problem.detail}`);
}

async function lookAround({ page, expectNoProblems, drainProblems }, index) {
  const late = drainProblems();
  expectNoProblems(`${index - 1} 歩目のあとに届いた問題`, problemLines(late));
  const here = new URL(page.url());
  return { path: here.pathname + here.search, late, candidates: await linkCandidates(page) };
}

async function pressLink(page, link) {
  const current = (await linkCandidates(page)).find((candidate) => candidate.index === link.index);
  if (current?.href !== link.href || current?.name !== link.name) {
    throw new Error(`押す前にリンクが入れ替わった: ${link.name}（${link.href}）のはずが ${current ? `${current.name}（${current.href}）` : "なし"}`);
  }
  await visibleLinks(page).nth(link.index).click();
}

async function followLink(walk, link, index) {
  const { page, step, expectNoProblems, quiet, drainProblems, screenOf } = walk;
  const before = new URL(page.url());
  const fromScreen = screenOf(before.pathname);
  if (link.kind === "restart") await page.goto(link.href);
  else await pressLink(page, link);
  await page.waitForURL((url) => url.href !== before.href || url.pathname + url.search === link.href, { timeout: QUIET_LIMIT_MS });
  await quiet();
  const arrived = new URL(page.url());
  const screen = screenOf(arrived.pathname);
  const problems = distinctProblems([
    ...drainProblems(),
    ...(screen === null ? [uiProblem("off-map", fromScreen, arrived.pathname)] : []),
    ...(await failureDisplays(page)).map((text) => uiProblem("no-alert", screen, text)),
  ]);
  expectNoProblems(`${index} 歩目 ${link.name}（${link.href}）`, problemLines(problems));
  if (problems.length > 0) await step(`${index} 歩目で問題: ${link.name}`, { screen });
  return { to: arrived.pathname + arrived.search, screen, problems };
}

export default async function uiRandomWalk(scenario) {
  const { page, run, step, note, options, expect, expectNoProblems } = scenario;
  expect(run.synthetic === true, "このシナリオは `launch --synthetic` で起動した run で回す");
  const settings = parseWalkOptions(options);
  const screenOf = screenMatcher(JSON.parse(await readFile(FEATURE_MAP, "utf8")).screens);
  const walk = { page, step, expectNoProblems, screenOf, quiet: trackRequests(page), drainProblems: collectProblems(page, screenOf) };
  await signInAs(scenario, settings.role);
  await walk.quiet();
  expectNoProblems(`${settings.role} でログインしてホームを開くまで`, problemLines(walk.drainProblems()));

  const route = [];
  const record = { ...settings, viewport: page.viewportSize(), startScreen: screenOf(new URL(page.url()).pathname) };
  try {
    await randomWalk({
      seed: settings.seed,
      steps: settings.steps,
      route,
      look: () => lookAround(walk, route.length + 1),
      follow: (link, index) => followLink(walk, link, index),
    });
    const final = route.at(-1);
    const late = walk.drainProblems();
    final.problems = distinctProblems([...final.problems, ...late]);
    expectNoProblems(`${settings.steps} 歩目のあとに届いた問題`, problemLines(late));
  } finally {
    note("ランダムウォーク", renderWalk(record, route));
  }
  const last = route.at(-1);
  await page.waitForURL((url) => url.pathname + url.search === last.to);
  await step(`${settings.steps} 歩たどった最後の画面`, { screen: last.screen });
}
