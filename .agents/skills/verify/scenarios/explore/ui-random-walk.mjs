import { readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { distinctProblems, parseWalkOptions, randomWalk, renderWalk, screenMatcher, uiProblem } from "../support/random-walk.mjs";

export const feature = "home-shell";
export const screens = [];

const GARDEN = "検証さんぽ園";
const QUIET_LIMIT_MS = 10_000;
const QUIET_ROUNDS = 50;
const ROLE_NAMES = Object.freeze({ owner: "園長", admin: "主任", member: "保育士" });

function trackRequests(page) {
  const pending = new Set();
  const waiters = [];
  const wake = () => { if (pending.size === 0) for (const resolve of waiters.splice(0)) resolve(); };
  const finish = (request) => { pending.delete(request); wake(); };
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) pending.clear();
    pending.add(request);
  });
  page.on("requestfinished", finish);
  page.on("requestfailed", finish);
  const idle = () => (pending.size === 0 ? Promise.resolve() : new Promise((resolve) => { waiters.push(resolve); }));
  const busyElements = () => page.evaluate(() => document.querySelectorAll('[aria-busy="true"]').length);
  return {
    async quiet() {
      for (let round = 0; round < QUIET_ROUNDS; round += 1) {
        const deadline = new AbortController();
        const outcome = await Promise.race([idle().then(() => "idle"), delay(QUIET_LIMIT_MS, "busy", { signal: deadline.signal }).catch(() => "idle")]);
        deadline.abort();
        if (outcome === "busy") throw new Error(`通信が ${QUIET_LIMIT_MS / 1000} 秒以内に終わらない: ${[...pending].map((request) => new URL(request.url()).pathname).join("、")}`);
        await page.evaluate(() => new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(resolve)); }));
        if (pending.size === 0 && await busyElements() === 0) return;
      }
      throw new Error(`描画のたびに通信か aria-busy が続き、${QUIET_ROUNDS} 回待っても終わらない`);
    },
  };
}

function collectSince(page) {
  const problems = [];
  page.on("console", (message) => { if (message.type() === "error") problems.push(uiProblem("console-error", message.text())); });
  page.on("pageerror", (error) => { problems.push(uiProblem("uncaught", error.message)); });
  page.on("response", (response) => { if (response.status() >= 500) problems.push(uiProblem("5xx", `${response.status()} ${new URL(response.url()).pathname}`)); });
  return () => problems.splice(0);
}

function visibleLinks(page) {
  return page.getByRole("link").filter({ visible: true });
}

async function linkCandidates(page) {
  const here = new URL(page.url());
  const anchors = await visibleLinks(page).evaluateAll((elements) => elements.map((element, index) => ({
    index,
    url: element.href,
    name: (element.getAttribute("aria-label") ?? (() => {
      const copy = element.cloneNode(true);
      for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
      return copy.textContent ?? "";
    })()).trim().replace(/\s+/gu, " "),
    newWindow: element.target !== "" && element.target !== "_self",
    download: element.hasAttribute("download"),
  })));
  return anchors.flatMap((anchor) => {
    if (anchor.url === "" || anchor.newWindow || anchor.download) return [];
    const target = new URL(anchor.url);
    if (target.origin !== here.origin) return [];
    const href = target.pathname + target.search;
    if (target.hash !== "" && href === here.pathname + here.search) return [];
    return [{ href, name: anchor.name, index: anchor.index }];
  });
}

function failureDisplays(page) {
  return page.evaluate(() => {
    const errorClass = /(?:--|__|-)error$/u;
    return [...document.querySelectorAll("[class]")]
      .filter((element) => [...element.classList].some((token) => errorClass.test(token)))
      .filter((element) => element.checkVisibility() && (element.textContent ?? "").trim() !== "")
      .filter((element) => element.closest('[role="alert"]') === null && element.querySelector('[role="alert"]') === null)
      .map((element) => (element.textContent ?? "").trim().replace(/\s+/gu, " ").slice(0, 80));
  });
}

async function signInAs({ page, seed, addMember, login, signedInHome, expect }, role) {
  const owner = await seed({ verified: true, garden: GARDEN, role: "owner", name: `検証 ${ROLE_NAMES.owner}` });
  const walker = role === "owner" ? owner : await seed({ verified: true, name: `検証 ${ROLE_NAMES[role]}` });
  if (walker !== owner) addMember(walker, owner.garden, role);
  expect(await login(walker) === 200, `${role} のログインに失敗した`);
  await signedInHome();
  await page.getByRole("region", { name: "所属する園" }).getByText(GARDEN).waitFor();
}

async function lookAround(page, screenOf) {
  const here = new URL(page.url());
  return { path: here.pathname + here.search, screen: screenOf(here.pathname), candidates: await linkCandidates(page) };
}

async function followLink({ page, step, expectNoProblems, requests, problemsSince, screenOf }, link, index) {
  const before = page.url();
  if (link.restart) await page.goto(link.href);
  else await visibleLinks(page).nth(link.index).click();
  await page.waitForURL((url) => url.href !== before || url.pathname + url.search === link.href);
  await requests.quiet();
  const arrived = new URL(page.url());
  const screen = screenOf(arrived.pathname);
  const problems = distinctProblems([
    ...problemsSince(),
    ...(screen === null ? [uiProblem("off-map", arrived.pathname)] : []),
    ...(await failureDisplays(page)).map((text) => uiProblem("no-alert", text)),
  ]);
  expectNoProblems(`${index} 歩目 ${link.name}（${link.href}）`, problems.map((problem) => `${problem.token}: ${problem.detail}`));
  if (problems.length > 0) await step(`${index} 歩目で問題: ${link.name}`, { screen });
  return { to: arrived.pathname + arrived.search, screen, problems };
}

export default async function uiRandomWalk(scenario) {
  const { page, run, step, note, options, expect } = scenario;
  expect(run.synthetic === true, "このシナリオは `launch --synthetic` で起動した run で回す");
  const walk = parseWalkOptions(options);
  const map = JSON.parse(await readFile(path.join(process.cwd(), "docs/harness/feature-map.json"), "utf8"));
  const walker = { ...scenario, requests: trackRequests(page), problemsSince: collectSince(page), screenOf: screenMatcher(map.screens) };
  await signInAs(scenario, walk.role);
  await walker.requests.quiet();
  scenario.expectNoProblems(`${walk.role} でログインしてホームを開くまで`, walker.problemsSince().map((problem) => `${problem.token}: ${problem.detail}`));

  const route = [];
  try {
    await randomWalk({ seed: walk.seed, steps: walk.steps, route, look: () => lookAround(page, walker.screenOf), follow: (link, index) => followLink(walker, link, index) });
  } finally {
    note("ランダムウォーク", renderWalk(walk, route));
  }
  expect(route.length === walk.steps, `${walk.steps} 歩のうち ${route.length} 歩しか記録していない`);
  await step(`${walk.steps} 歩たどった最後の画面`, { screen: route.at(-1).screen });
}
