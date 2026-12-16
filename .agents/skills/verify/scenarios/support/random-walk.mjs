const WALK_ROLES = Object.freeze(["owner", "admin", "member"]);
const DEFAULT_WALK_STEPS = 30;
const MAX_WALK_STEPS = 500;
export const HOME_RESTART = Object.freeze({ href: "/", name: "（リンクがないのでホームを開き直す）", restart: true });

const SEED_LIMIT = 2 ** 32;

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
      const parameters = segments.filter((segment) => segment.startsWith(":")).length;
      const body = segments.map((segment) => `/${segment.startsWith(":") ? "[^/]+" : escapeRegExp(segment)}`).join("");
      return { id: screen.id, parameters, pattern: new RegExp(`^${body}/?$`, "u") };
    })
    .sort((left, right) => left.parameters - right.parameters || left.id.localeCompare(right.id));
  return (pathname) => patterns.find((candidate) => candidate.pattern.test(pathname))?.id ?? null;
}

function linkKey(link) {
  return `${link.href}\u0000${link.name}`;
}

export function pickLink(random, candidates) {
  const unique = [...new Map(candidates.map((link) => [linkKey(link), link])).values()]
    .sort((left, right) => (linkKey(left) < linkKey(right) ? -1 : linkKey(left) > linkKey(right) ? 1 : 0));
  if (unique.length === 0) return null;
  return unique[Math.floor(random() * unique.length)];
}

const UI_FAILURES = Object.freeze({
  "5xx": "5xx 応答",
  uncaught: "未捕捉の例外",
  "console-error": "コンソールエラー",
  "off-map": "機能マップにない画面",
  "no-alert": "role=alert のない失敗表示",
});

export function uiProblem(token, detail) {
  if (!Object.hasOwn(UI_FAILURES, token)) throw new Error(`UI の失敗のトークンではない: ${token}`);
  return { token, detail };
}

export function distinctProblems(problems) {
  return [...new Map(problems.map((problem) => [`${problem.token}\u0000${problem.detail}`, problem])).values()];
}

export function fingerprint(screen, problem) {
  return `ui ${screen ?? "-"};${problem.token};-`;
}

export async function randomWalk({ seed, steps, look, follow, route = [] }) {
  const random = createRandom(seed);
  for (let index = 1; index <= steps; index += 1) {
    const here = await look();
    const link = pickLink(random, here.candidates) ?? HOME_RESTART;
    route.push({ index, from: here.path, fromScreen: here.screen, link, ...await follow(link, index) });
  }
  return route;
}

function cell(value) {
  return String(value).replaceAll("|", "\\|").replaceAll("\n", " ");
}

function problemCell(entry) {
  if (entry.problems.length === 0) return "—";
  return entry.problems.map((problem) => `\`${cell(fingerprint(entry.screen ?? entry.fromScreen, problem))}\` ${cell(problem.detail)}`).join("<br>");
}

export function renderWalk({ seed, steps, role }, route) {
  const failed = route.filter((entry) => entry.problems.length > 0);
  return [
    `- seed: \`${seed}\` / 役割: ${role} / 歩数: ${steps}`,
    `- 再実行: \`node scripts/verify-app.mjs run explore/ui-random-walk --seed ${seed} --steps ${steps} --role ${role}\``,
    `- 画面 ID の列: ${[route[0]?.fromScreen, ...route.map((entry) => entry.screen)].map((screen) => screen ?? "?").join(" → ")}`,
    `- 問題のあった歩: ${failed.length} / ${route.length}`,
    "",
    "| 歩 | 元の URL | たどったリンク | 着いた URL | 画面 | 問題（fingerprint と内容） |",
    "|---|---|---|---|---|---|",
    ...route.map((entry) => `| ${entry.index} | \`${cell(entry.from)}\` | ${cell(entry.link.name)}（\`${cell(entry.link.href)}\`） | \`${cell(entry.to)}\` | ${entry.screen ?? "—"} | ${problemCell(entry)} |`),
  ];
}
