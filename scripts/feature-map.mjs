import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { optionalInput } from "./cli-input.mjs";

export const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const clientAppDirectory = "apps/client/app";
export const routesFile = `${clientAppDirectory}/routes.ts`;
export const shellFile = `${clientAppDirectory}/app-shell.tsx`;
export const navigationFile = `${clientAppDirectory}/app-navigation.ts`;
export const backLinkFile = `${clientAppDirectory}/back-link.tsx`;
export const recipesDirectory = ".agents/skills/verify/features";
export const outputJson = "docs/harness/feature-map.json";
export const outputMarkdown = "docs/harness/feature-map.md";

const TEXT_TAGS = {
  headings: ["h1", "h2", "h3"],
  buttons: ["button"],
  labels: ["label", "legend"],
};

const copyButtonPattern = /(?:\b[A-Z][A-Z_]*_BUTTON\s*=|\b[a-z][A-Za-z]*[bB]utton:|\bbutton:)\s*"([^"]+)"/gu;

const headingTextPattern = /\b(?:heading|[a-z][A-Za-z]*Heading)(?:=|:\s*)"([^"]+)"/gu;
const composeDefinitionFile = /-compose\/definition\.ts$/u;
const imageComposeDefinition = /: ImageComposeDefinition</u;
const composeDefinitionTexts = {
  見出し: /\b(?:heading|[a-z][A-Za-z]*Heading):\s*("[^"]+")?/gu,
  項目名: /\blabel:\s*("[^"]+")?/gu,
  ボタン名: /\b(?:button|[a-z][A-Za-z]*Button):\s*("[^"]+")?/gu,
};

const developmentRoutesBlock = /^const developmentRoutes = \[\n([\s\S]*?)^\];$/mu;
const developmentRoutesSpread = "...(import.meta.env.DEV ? developmentRoutes : [])";

const AVAILABILITY_NOTES = Object.freeze({
  always: null,
  "development-only": Object.freeze({ label: "開発ビルドのみ", detail: "本番ビルドでは未登録で、ページが見つからない画面になる" }),
});

function availabilityNote(screen) {
  return AVAILABILITY_NOTES[screen.availability];
}

function routesIn(source, availability) {
  const routes = [];
  const pattern = /\b(index|route)\(\s*(?:"([^"]*)"\s*,\s*)?"([^"]+)"\s*\)/gu;
  for (const match of source.matchAll(pattern)) {
    const [, kind, routePath, modulePath] = match;
    if (kind === "route" && routePath === undefined) continue;
    const pathname = kind === "index" ? "/" : `/${routePath}`;
    routes.push({ path: pathname, module: modulePath, id: path.basename(modulePath).replace(/\.[jt]sx?$/u, ""), availability });
  }
  return routes;
}

export function parseRoutes(source) {
  const block = source.match(developmentRoutesBlock);
  const rest = block ? source.replace(block[0], "") : source;
  const environmentUses = rest.split("import.meta.env").length - 1;
  const spreadUses = rest.split(developmentRoutesSpread).length - 1;
  if (environmentUses !== spreadUses || spreadUses !== (block ? 1 : 0)) {
    throw new Error(`routes.ts で import.meta.env を使えるのは developmentRoutes を ${developmentRoutesSpread} で1回だけ展開する形だけ`);
  }
  return [...routesIn(rest, "always"), ...(block ? routesIn(block[1], "development-only") : [])];
}

function collapse(text) {
  return text.replace(/\s+/gu, " ").trim();
}

function unique(values) {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right, "ja"));
}

function openingTagEnd(source, start) {
  let depth = 0;
  let quote = null;
  for (let index = start; index < source.length; index += 1) {
    const character = source[index];
    if (quote) {
      if (character === quote) quote = null;
      continue;
    }
    if (character === "\"" || character === "'" || character === "`") quote = character;
    else if (character === "{") depth += 1;
    else if (character === "}") depth -= 1;
    else if (character === ">" && depth === 0) return index;
  }
  return -1;
}

function expressionEnd(source, start) {
  let depth = 0;
  let quote = null;
  for (let index = start; index < source.length; index += 1) {
    const character = source[index];
    if (quote) {
      if (character === "\\") index += 1;
      else if (character === quote) quote = null;
      continue;
    }
    if (character === "\"" || character === "'" || character === "`") quote = character;
    else if (character === "{") depth += 1;
    else if (character === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

const CONTROL_TAGS = ["select", "textarea", "option"];

function skipControl(source, index) {
  const name = CONTROL_TAGS.find((control) => source.startsWith(`<${control}`, index) && /[\s>/]/u.test(source[index + control.length + 1] ?? ""));
  if (!name) return null;
  const openEnd = openingTagEnd(source, index + 1);
  if (openEnd < 0) return null;
  if (source[openEnd - 1] === "/") return openEnd;
  const close = source.indexOf(`</${name}>`, openEnd);
  return close < 0 ? null : close + name.length + 2;
}

function parsePhraseLiteral(elements) {
  try {
    const phrases = JSON.parse(`[${elements.replace(/,\s*$/u, "")}]`);
    return phrases.every((phrase) => typeof phrase === "string") ? phrases : null;
  } catch {
    return null;
  }
}

function phraseTextElement(source, index) {
  if (!/^<PhraseText[\s/]/u.test(source.slice(index, index + 12))) return null;
  const end = openingTagEnd(source, index + 1);
  if (end < 0) return null;
  const literal = /\bphrases=\{\[(.*)\]\}/su.exec(source.slice(index, end));
  if (!literal) return { text: "", end };
  const phrases = parsePhraseLiteral(literal[1]);
  if (phrases === null) throw new Error(`PhraseText の phrases は二重引用符の文字列だけの配列で書く: ${literal[0]}`);
  return { text: phrases.join(""), end };
}

function elementText(source, tag, start) {
  const segments = [];
  let buffer = "";
  let depth = 1;
  const flush = () => {
    segments.push(buffer);
    buffer = "";
  };
  for (let index = start; index < source.length; index += 1) {
    const character = source[index];
    if (character === "{") {
      flush();
      const end = expressionEnd(source, index);
      if (end < 0) break;
      index = end;
      continue;
    }
    if (character !== "<") {
      buffer += character;
      continue;
    }
    const phrased = phraseTextElement(source, index);
    if (phrased !== null) {
      if (phrased.text) buffer += phrased.text;
      else flush();
      index = phrased.end;
      continue;
    }
    flush();
    const skipped = skipControl(source, index);
    if (skipped !== null) {
      index = skipped;
      continue;
    }
    if (source.startsWith(`</${tag}`, index) && /[\s>]/u.test(source[index + tag.length + 2] ?? "")) {
      depth -= 1;
      if (depth === 0) break;
    } else if (source.startsWith(`<${tag}`, index) && /[\s>]/u.test(source[index + tag.length + 1] ?? "")) {
      depth += 1;
    }
    const end = openingTagEnd(source, index + 1);
    if (end < 0) break;
    if (source[end - 1] === "/" && source.startsWith(`<${tag}`, index)) depth -= 1;
    index = end;
  }
  flush();
  return segments.map(collapse).filter(Boolean).join(" ");
}

export function staticTexts(source, tag) {
  const texts = [];
  const pattern = new RegExp(`<${tag}(?=[\\s>])`, "gu");
  for (const match of source.matchAll(pattern)) {
    const end = openingTagEnd(source, match.index + tag.length + 1);
    if (end < 0 || source[end - 1] === "/") continue;
    const text = elementText(source, tag, end + 1);
    if (text) texts.push(text);
  }
  return texts;
}

const composeFieldAttributes = ["label", "requirement", "hint"];

export function composeFieldTexts(source) {
  return [...source.matchAll(/<ComposeField(?=\s)/gu)].flatMap((match) => {
    const end = openingTagEnd(source, match.index + 1);
    if (end < 0) return [];
    const tag = source.slice(match.index, end);
    const text = composeFieldAttributes.map((name) => new RegExp(`\\s${name}="([^"]+)"`, "u").exec(tag)?.[1]).filter(Boolean).join(" ");
    return /\slabel="/u.test(tag) ? [text] : [];
  });
}

export function parseBackLinkPaths(source) {
  const table = source.match(/^const FIXED_BACK_LINK_PATHS\b[^=]*= \{\n([\s\S]*?)^\};$/mu);
  if (!table) throw new Error(`${backLinkFile} の FIXED_BACK_LINK_PATHS を読めない`);
  return Object.fromEntries([...table[1].matchAll(/^\s*"?([^":\s]+)"?:\s*"(\/[^"]*)",?$/gmu)].map(([, destination, to]) => [destination, to]));
}

const BRAND_LINK_PATH = "/";
const HISTORY_LINK_PATH = "/runs";

export function extractUi(source, backLinkPaths = {}) {
  const ui = {};
  for (const [key, tags] of Object.entries(TEXT_TAGS)) {
    ui[key] = unique(tags.flatMap((tag) => staticTexts(source, tag)));
  }
  const quoted = (pattern) => [...source.matchAll(pattern)].map((match) => match[1]);
  ui.headings = unique([...ui.headings, ...quoted(headingTextPattern)]);
  ui.labels = unique([...ui.labels, ...composeFieldTexts(source)]);
  ui.buttons = unique([...ui.buttons, ...quoted(copyButtonPattern)]);
  ui.ariaLabels = unique([...source.matchAll(/aria-label="([^"]+)"/gu)].map((match) => match[1]));
  const backLinks = [...source.matchAll(/\bdestination(?:=|:\s*)"([^"]+)"/gu)]
    .map((match) => match[1])
    .filter((destination) => Object.hasOwn(backLinkPaths, destination))
    .map((destination) => backLinkPaths[destination]);
  const brandLinks = /<BrandLink\b/u.test(source) ? [BRAND_LINK_PATH] : [];
  const historyLinks = /\baiRunHistoryPath\(/u.test(source) ? [HISTORY_LINK_PATH] : [];
  ui.links = unique([...[...source.matchAll(/\b(?:to|href)(?:=|:\s*)"(\/[^"#?]*)/gu)].map((match) => match[1]), ...backLinks, ...historyLinks, ...brandLinks]);
  return ui;
}

export function extractDefinitionUi(file, source) {
  const ui = extractUi(source);
  const texts = Object.fromEntries(Object.entries(composeDefinitionTexts).map(([name, pattern]) => [name, [...source.matchAll(pattern)].map((match) => match[1]?.slice(1, -1))]));
  const keptInCopy = imageComposeDefinition.test(source) ? ["ボタン名"] : [];
  const unread = Object.keys(texts).filter((name) => texts[name].includes(undefined) || (texts[name].length === 0 && !keptInCopy.includes(name)));
  if (unread.length > 0) throw new Error(`${file} から${unread.join("・")}を読めない。作成画面の定義の文言は、二重引用符の文字列で直接書く`);
  return { ...ui, labels: unique(texts.項目名) };
}

function isComposeDefinition(file) {
  return composeDefinitionFile.test(file);
}

function uiOf(file, source, backLinkPaths) {
  return isComposeDefinition(file) ? extractDefinitionUi(file, source) : extractUi(source, backLinkPaths);
}

export function extractMeta(source) {
  return {
    title: source.match(/\{\s*title:\s*"([^"]+)"/u)?.[1] ?? null,
    description: source.match(/name:\s*"description",\s*content:\s*"([^"]+)"/u)?.[1] ?? null,
  };
}

export function relativeImports(source, { styles = false } = {}) {
  return [...source.matchAll(/^\s*(?:import|export)\s+(?:[^"';]*?\s+from\s+)?["'](\.{1,2}\/[^"']+)["']/gmu)]
    .map((match) => match[1])
    .filter((specifier) => styles || !specifier.endsWith(".css"));
}

export function moduleCandidates(fromFile, specifier) {
  const joined = path.posix.join(path.posix.dirname(fromFile), specifier);
  const base = joined.endsWith(".js") ? joined.slice(0, -".js".length) : joined;
  return [base, `${base}.tsx`, `${base}.ts`, `${base}/index.tsx`, `${base}/index.ts`];
}

async function resolveModule(root, fromFile, specifier) {
  for (const candidate of moduleCandidates(fromFile, specifier)) {
    const file = path.join(root, candidate);
    if (optionalInput(`${fromFile} の import`, file, { kind: "path-stats" })?.isFile()) return { file: candidate, text: await readFile(file, "utf8") };
  }
  return null;
}

function isUiModule(file) {
  return file.endsWith(".tsx") || path.posix.basename(file) === "copy.ts" || isComposeDefinition(file);
}

async function uiModulesOf(root, entryFile, entryText) {
  const visited = new Map([[entryFile, entryText]]);
  const queue = [[entryFile, entryText]];
  while (queue.length > 0) {
    const [file, text] = queue.shift();
    for (const specifier of relativeImports(text)) {
      const resolved = await resolveModule(root, file, specifier);
      if (!resolved || !isUiModule(resolved.file) || visited.has(resolved.file)) continue;
      visited.set(resolved.file, resolved.text);
      queue.push([resolved.file, resolved.text]);
    }
  }
  return visited;
}

export function mergeUi(parts) {
  const merged = { headings: [], buttons: [], labels: [], ariaLabels: [], links: [] };
  for (const part of parts) {
    for (const key of Object.keys(merged)) merged[key].push(...part[key]);
  }
  for (const key of Object.keys(merged)) merged[key] = unique(merged[key]);
  return merged;
}

export function parseNavigation(shellSource, navigationSource) {
  const items = new Map([...navigationSource.matchAll(/const (\w+): NavItem = \{ id: "[^"]+", to: "([^"]+)", label: "([^"]+)" \};/gu)]
    .map(([, name, to, label]) => [name, { label, to }]));
  const lists = /return canManageGarden \? \[([^\]]+)\] : \[([^\]]+)\];/u.exec(navigationSource);
  if (lists === null) throw new Error(`${navigationFile} の navItems から項目の並びを読めない`);
  const [managers, everyone] = [lists[1], lists[2]].map((list) => list.split(",").map((name) => name.trim()));
  const ordered = managers.map((name) => {
    const item = items.get(name);
    if (item === undefined) throw new Error(`${navigationFile} に ${name} の定義がない`);
    return everyone.includes(name) ? item : { ...item, audience: "園長・副管理者のみ" };
  });
  return [...shellSource.matchAll(/<nav\b[^>]*aria-label="([^"]+)"[^>]*>([\s\S]*?)<\/nav>/gu)]
    .map(([, name, body]) => ({ name, items: body.includes("<NavigationLinks") ? ordered : [] }));
}

export function parseRecipe(file, text) {
  const frontMatter = text.match(/^---\n([\s\S]*?)\n---\n/u);
  const fields = {};
  for (const line of frontMatter?.[1].split("\n") ?? []) {
    const separator = line.indexOf(":");
    if (separator > 0) fields[line.slice(0, separator).trim()] = line.slice(separator + 1).trim();
  }
  return {
    file,
    feature: fields.feature ?? null,
    title: text.match(/^# (.+)$/mu)?.[1] ?? null,
    screens: (fields.screens ?? "").split(",").map((value) => value.trim()).filter(Boolean),
  };
}

export function coverageProblems(screens, recipes) {
  const problems = [];
  const screenIds = new Set(screens.map((screen) => screen.id));
  const features = new Map();
  for (const recipe of recipes) {
    if (!recipe.feature) problems.push(`${recipe.file}: front matter に feature がない`);
    if (!recipe.title) problems.push(`${recipe.file}: H1 の見出しがない`);
    if (recipe.screens.length === 0) problems.push(`${recipe.file}: screens が空`);
    if (recipe.feature && features.has(recipe.feature)) {
      problems.push(`${recipe.file}: feature ${recipe.feature} が ${features.get(recipe.feature)} と重複`);
    }
    if (recipe.feature) features.set(recipe.feature, recipe.file);
    for (const id of recipe.screens) {
      if (!screenIds.has(id)) problems.push(`${recipe.file}: 存在しない画面 ${id} を参照している`);
    }
  }
  const covered = new Set(recipes.flatMap((recipe) => recipe.screens));
  for (const screen of screens) {
    if (!covered.has(screen.id)) problems.push(`画面 ${screen.id}（${screen.path}）を担当する検証レシピがない`);
  }
  return problems;
}

async function loadManifest(root) {
  const distEntry = path.join(root, "packages/contracts/dist/index.js");
  try {
    const contracts = await import(pathToFileURL(distEntry).href);
    return contracts.CORE6_MANIFEST;
  } catch (error) {
    if (error.code === "ERR_MODULE_NOT_FOUND") {
      throw new Error("packages/contracts/dist がない。先に `pnpm exec tsc -b` を実行する。");
    }
    throw error;
  }
}

async function loadRecipes(root) {
  const directory = path.join(root, recipesDirectory);
  const names = (await readdir(directory)).filter((name) => name.endsWith(".md") && name !== "README.md").sort();
  return Promise.all(names.map(async (name) => parseRecipe(
    `${recipesDirectory}/${name}`,
    await readFile(path.join(directory, name), "utf8"),
  )));
}

export async function buildFeatureMap(root = repositoryRoot) {
  const routes = parseRoutes(await readFile(path.join(root, routesFile), "utf8"));
  const shellSource = await readFile(path.join(root, shellFile), "utf8");
  const navigationSource = await readFile(path.join(root, navigationFile), "utf8");
  const backLinkPaths = parseBackLinkPaths(await readFile(path.join(root, backLinkFile), "utf8"));
  const manifest = await loadManifest(root);
  const recipes = await loadRecipes(root);

  const modulesByRoute = new Map();
  const usage = new Map();
  for (const route of routes) {
    const file = `${clientAppDirectory}/${route.module}`;
    const modules = await uiModulesOf(root, file, await readFile(path.join(root, file), "utf8"));
    modulesByRoute.set(route.id, modules);
    for (const moduleFile of modules.keys()) {
      if (moduleFile === file) continue;
      usage.set(moduleFile, [...(usage.get(moduleFile) ?? []), route.id]);
    }
  }

  const sharedFiles = [...usage.entries()].filter(([, users]) => users.length > 1).map(([file]) => file);
  const moduleText = new Map([...modulesByRoute.values()].flatMap((modules) => [...modules.entries()]));

  const screens = routes.map((route) => {
    const modules = modulesByRoute.get(route.id);
    const entryFile = `${clientAppDirectory}/${route.module}`;
    const owned = [...modules.keys()].filter((file) => !sharedFiles.includes(file));
    return {
      id: route.id,
      path: route.path,
      availability: route.availability,
      module: entryFile,
      ...extractMeta(modules.get(entryFile)),
      features: manifest.filter((entry) => entry.route === route.path).map((entry) => entry.featureId),
      recipes: recipes.filter((recipe) => recipe.screens.includes(route.id)).map((recipe) => recipe.file),
      components: owned.filter((file) => file !== entryFile).sort(),
      sharedComponents: [...modules.keys()].filter((file) => sharedFiles.includes(file)).sort(),
      ui: mergeUi(owned.map((file) => uiOf(file, modules.get(file), backLinkPaths))),
    };
  });

  const shared = sharedFiles.sort().map((file) => ({
    module: file,
    usedBy: [...usage.get(file)].sort(),
    ui: uiOf(file, moduleText.get(file), backLinkPaths),
  }));

  const screenPaths = new Set(screens.map((screen) => screen.path));
  const manifestEntries = manifest.map((entry) => ({
    featureId: entry.featureId,
    name: entry.name,
    route: entry.route,
    uiType: entry.uiType,
    runnable: entry.runnable,
    screen: screens.find((screen) => screen.path === entry.route)?.id ?? null,
  }));

  const findings = manifestEntries
    .filter((entry) => !screenPaths.has(entry.route))
    .map((entry) => `Feature Manifest の ${entry.featureId}（${entry.route}）に対応する画面がない`);

  return {
    sources: [routesFile, shellFile, navigationFile, "packages/contracts/src/feature-manifest.ts", `${recipesDirectory}/*.md`],
    screens,
    navigation: parseNavigation(shellSource, navigationSource),
    shared,
    manifest: manifestEntries,
    recipes: recipes.map(({ file, feature, title, screens: covered }) => ({ file, feature, title, screens: covered })),
    findings,
    problems: coverageProblems(screens, recipes),
  };
}

function cell(value) {
  return String(value).replaceAll("|", "\\|");
}

function list(values) {
  return values.length === 0 ? "—" : values.map((value) => `\`${value}\``).join("、");
}

function relativeLink(fromFile, toFile) {
  return path.posix.relative(path.posix.dirname(fromFile), toFile);
}

export function renderMarkdown(map) {
  const lines = [
    "# 機能マップ",
    "",
    "利用者から見た画面・UI要素の一覧。エージェントと人間は、画面を `画面ID`（例 `mail`）、要素を `画面ID › 種類「名前」`（例 `login › ボタン「ログイン」`）で指す。",
    "",
    `このファイルは \`node scripts/feature-map.mjs --write\` が生成する。手で編集しない。元データは ${map.sources.map((source) => `\`${source}\``).join("、")}。ずれは \`tests/feature-map.test.mjs\` が検出する。各画面の操作手順は検証レシピ（[一覧](${relativeLink(outputMarkdown, `${recipesDirectory}/README.md`)})）を参照する。`,
    "",
    "抽出するのはソースに直書きされた文字列だけ。状態や変数で変わる文言は含まない。実画面の名前は検証時にアクセシビリティツリーで確かめる。",
    "",
    "## 画面一覧",
    "",
    "| 画面ID | パス | タイトル | Manifest | 検証レシピ |",
    "|---|---|---|---|---|",
    ...map.screens.map((screen) => `| \`${screen.id}\` | \`${screen.path}\`${availabilityNote(screen) ? `（${availabilityNote(screen).label}）` : ""} | ${cell(screen.title ?? "—")} | ${list(screen.features)} | ${screen.recipes.map((file) => `[${path.posix.basename(file, ".md")}](${relativeLink(outputMarkdown, file)})`).join("、") || "—"} |`),
    "",
    "## ナビゲーション",
    "",
    ...map.navigation.flatMap((navigation) => [
      `- ${navigation.name}: ${navigation.items.map((item) => `「${item.label}」→ \`${item.to}\`${item.audience ? `（${item.audience}）` : ""}`).join("、")}`,
    ]),
    "",
    "## Feature Manifest",
    "",
    "| featureId | 名前 | ルート | UI | runnable | 画面 |",
    "|---|---|---|---|---|---|",
    ...map.manifest.map((entry) => `| \`${entry.featureId}\` | ${entry.name} | \`${entry.route}\` | ${entry.uiType} | ${entry.runnable} | ${entry.screen ? `\`${entry.screen}\`` : "なし"} |`),
    "",
    "## 検出事項",
    "",
    ...(map.findings.length === 0 ? ["なし"] : map.findings.map((finding) => `- ${finding}`)),
    "",
    "## 画面ごとのUI要素",
    "",
  ];
  for (const screen of map.screens) {
    lines.push(
      `### \`${screen.id}\` — ${screen.title ?? screen.path}`,
      "",
      `- パス: \`${screen.path}\``,
      ...(availabilityNote(screen) ? [`- 公開範囲: ${availabilityNote(screen).label}（${availabilityNote(screen).detail}）`] : []),
      `- 説明: ${screen.description ?? "—"}`,
      `- モジュール: \`${screen.module}\``,
      `- 専用部品: ${list(screen.components)}`,
      `- 共通部品: ${list(screen.sharedComponents)}`,
      `- 見出し: ${list(screen.ui.headings)}`,
      `- ボタン: ${list(screen.ui.buttons)}`,
      `- ラベル: ${list(screen.ui.labels)}`,
      `- aria-label: ${list(screen.ui.ariaLabels)}`,
      `- リンク先: ${list(screen.ui.links)}`,
      "",
    );
  }
  lines.push("## 共通部品", "");
  for (const entry of map.shared) {
    lines.push(
      `### \`${entry.module}\``,
      "",
      `- 使う画面: ${list(entry.usedBy)}`,
      `- 見出し: ${list(entry.ui.headings)}`,
      `- ボタン: ${list(entry.ui.buttons)}`,
      `- ラベル: ${list(entry.ui.labels)}`,
      `- aria-label: ${list(entry.ui.ariaLabels)}`,
      `- リンク先: ${list(entry.ui.links)}`,
      "",
    );
  }
  return `${lines.join("\n").replace(/\n+$/u, "")}\n`;
}

export function renderJson(map) {
  return `${JSON.stringify({ ...map, problems: undefined }, null, 2)}\n`;
}

async function main(argv) {
  const mode = argv.includes("--write") ? "write" : "check";
  const map = await buildFeatureMap();
  if (map.problems.length > 0) {
    console.error(["検証レシピと画面の対応にずれがある:", ...map.problems.map((problem) => `- ${problem}`)].join("\n"));
    process.exitCode = 1;
    return;
  }
  const outputs = [[outputJson, renderJson(map)], [outputMarkdown, renderMarkdown(map)]];
  if (mode === "write") {
    for (const [file, content] of outputs) await writeFile(path.join(repositoryRoot, file), content);
    console.log(`更新: ${outputs.map(([file]) => file).join(", ")}（画面 ${map.screens.length}、レシピ ${map.recipes.length}）`);
    return;
  }
  const stale = [];
  for (const [file, content] of outputs) {
    if (optionalInput("機能マップ", path.join(repositoryRoot, file), { kind: "text" }) !== content) stale.push(file);
  }
  if (stale.length > 0) {
    console.error(`機能マップが古い: ${stale.join(", ")}。\`node scripts/feature-map.mjs --write\` で再生成する。`);
    process.exitCode = 1;
    return;
  }
  console.log(`機能マップは最新（画面 ${map.screens.length}、レシピ ${map.recipes.length}）`);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
