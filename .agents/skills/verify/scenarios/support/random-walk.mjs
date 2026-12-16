export const WALK_ROLE_NAMES = Object.freeze({ owner: "園長", admin: "主任", member: "保育士" });
const WALK_ROLES = Object.freeze(Object.keys(WALK_ROLE_NAMES));
const DEFAULT_WALK_STEPS = 30;
const MAX_WALK_STEPS = 500;
const SEED_LIMIT = 2 ** 32;
const UI_FAILURE_TOKENS = new Set(["5xx", "uncaught", "console-error", "off-map", "no-alert"]);
const BROWSER_CLIENT_ERROR = /^Failed to load resource: the server responded with a status of 4\d\d\b/u;
const ERROR_CLASS = /(?:--|__|-)error$/u;

export const HOME_RESTART = Object.freeze({ kind: "restart", href: "/", name: "（リンクがないのでホームを開き直す）" });

export function createRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / SEED_LIMIT;
  };
}

function wholeNumber(name, value, { min, max }) {
  if (typeof value !== "string" || !/^\d+$/u.test(value) || Number(value) < min || Number(value) > max) {
    throw new Error(`--${name} は ${min} 以上 ${max} 以下の整数で指定する（「${value}」を受け取った）`);
  }
  return Number(value);
}

export function parseWalkOptions(options, { now = Date.now } = {}) {
  const role = options.role ?? "owner";
  if (!WALK_ROLES.includes(role)) throw new Error(`--role は ${WALK_ROLES.join(" / ")} のいずれか（「${role}」を受け取った）`);
  return {
    seed: options.seed === undefined ? now() % SEED_LIMIT : wholeNumber("seed", options.seed, { min: 0, max: SEED_LIMIT - 1 }),
    steps: options.steps === undefined ? DEFAULT_WALK_STEPS : wholeNumber("steps", options.steps, { min: 1, max: MAX_WALK_STEPS }),
    role,
  };
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

export function screenMatcher(screens) {
  const patterns = screens
    .filter((screen) => screen.path !== "/*")
    .map((screen) => {
      const segments = screen.path.split("/").filter((segment) => segment !== "");
      const shape = segments.map((segment) => (segment.startsWith(":") ? "1" : "0")).join("");
      const body = segments.map((segment) => `/${segment.startsWith(":") ? "[^/]+" : escapeRegExp(segment)}`).join("");
      return { id: screen.id, shape, pattern: new RegExp(`^${body}/?$`, "u") };
    })
    .sort((left, right) => left.shape.localeCompare(right.shape) || left.id.localeCompare(right.id));
  return (pathname) => patterns.find((candidate) => candidate.pattern.test(pathname))?.id ?? null;
}

export function linkTargets(anchors, here) {
  return anchors.flatMap((anchor) => {
    if (anchor.url === "" || anchor.newWindow || anchor.download) return [];
    const target = new URL(anchor.url);
    if (target.origin !== here.origin) return [];
    const href = target.pathname + target.search;
    if (target.hash !== "" && href === here.pathname + here.search) return [];
    return [{ kind: "click", href, name: anchor.name, index: anchor.index }];
  });
}

export function failureDisplayTexts(elements) {
  return elements
    .filter((element) => element.classes.some((token) => ERROR_CLASS.test(token)))
    .filter((element) => element.visible && element.text !== "" && !element.insideAlert && !element.containsAlert)
    .map((element) => element.text);
}

export function uiProblem(token, screen, detail) {
  if (!UI_FAILURE_TOKENS.has(token)) throw new Error(`UI の失敗のトークンではない: ${token}`);
  return { token, screen, detail };
}

export function consoleProblem(type, text, screen) {
  if (type !== "error" || BROWSER_CLIENT_ERROR.test(text)) return null;
  return uiProblem("console-error", screen, text);
}

export function fingerprint(problem) {
  return `ui ${problem.screen ?? "-"};${problem.token};-`;
}

export function distinctProblems(problems) {
  return [...new Map(problems.map((problem) => [`${fingerprint(problem)}\u0000${problem.detail}`, problem])).values()];
}

function linkKey(link) {
  return `${link.href}\u0000${link.name}`;
}

export function pickLink(random, candidates) {
  const unique = new Map();
  for (const link of candidates) if (!unique.has(linkKey(link))) unique.set(linkKey(link), link);
  const keys = [...unique.keys()].sort();
  if (keys.length === 0) return null;
  return unique.get(keys[Math.floor(random() * keys.length)]);
}

export async function randomWalk({ seed, steps, route, look, follow }) {
  const random = createRandom(seed);
  for (let index = 1; index <= steps; index += 1) {
    const here = await look();
    const previous = route.at(-1);
    if (previous !== undefined) previous.problems = distinctProblems([...previous.problems, ...here.late]);
    const link = pickLink(random, here.candidates) ?? HOME_RESTART;
    route.push({ index, from: here.path, link, ...await follow(link, index) });
  }
}

function cell(value) {
  return String(value).replaceAll("|", "\\|").replaceAll("\n", " ");
}

function problemCell(entry) {
  if (entry.problems.length === 0) return "—";
  return entry.problems.map((problem) => `\`${cell(fingerprint(problem))}\` ${cell(problem.detail)}`).join("<br>");
}

export function renderWalk({ seed, steps, role, viewport, startScreen }, route) {
  const failed = route.filter((entry) => entry.problems.length > 0);
  const size = `${viewport.width}x${viewport.height}`;
  return [
    `- seed: \`${seed}\` / 役割: ${role} / 歩数: ${steps} / 画面サイズ: ${size}`,
    `- 再実行: \`node scripts/verify-app.mjs run explore/ui-random-walk --seed ${seed} --steps ${steps} --role ${role} --viewport ${size}\``,
    `- 画面 ID の列: ${[startScreen, ...route.map((entry) => entry.screen)].map((screen) => screen ?? "?").join(" → ")}`,
    `- 問題のあった歩: ${failed.length} / ${route.length}`,
    "",
    "| 歩 | 元の URL | たどったリンク | 着いた URL | 画面 | 問題（fingerprint と内容） |",
    "|---|---|---|---|---|---|",
    ...route.map((entry) => `| ${entry.index} | \`${cell(entry.from)}\` | ${cell(entry.link.name)}（\`${cell(entry.link.href)}\`） | \`${cell(entry.to)}\` | ${entry.screen ?? "—"} | ${problemCell(entry)} |`),
  ];
}
