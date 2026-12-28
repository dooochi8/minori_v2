const SKILL_DOCUMENT = /^\.(?:agents|cursor)\/skills\//u;
const PAST_RECORD = /^docs\/(?:harness\/mistakes\.md$|verification\/)/u;
const RUNNERS = new Set(["pnpm", "npx", "node", "python3", "bash", "sh"]);
const REPOSITORY_SCRIPT = /^(?:\.\/)?((?:scripts|tests|apps|packages|poc|\.agents)\/\S+)$/u;
const TEST_FILE = /\.test\.[cm]?[jt]s$/u;
const WORD = /^[\w@./][\w@./:+-]*$/u;
const OPTION = /^(--?[A-Za-z][\w-]*)(?:=(.*))?$/u;
const NUMBER = /^-?\d[\w.:/-]*/u;
const ENVIRONMENT = /([A-Z][A-Z0-9_]*)=["']?(-?\d[\w.:/-]*)/gu;
const CODE_MARK = "`";
const COMMAND_END = new Set(["&&", "||", ";", "|"]);

export const isSkillDocument = (file) => SKILL_DOCUMENT.test(file);
const canBeSource = (file) => !isSkillDocument(file) && !PAST_RECORD.test(file);

function logicalLines(markdown) {
  const lines = [];
  let continued = null;
  for (const [index, text] of markdown.split("\n").entries()) {
    const line = continued ?? { number: index + 1, text: "" };
    const continues = /\\\r?$/u.test(text);
    line.text += continues ? `${text.replace(/\\\r?$/u, "")} ` : text;
    if (continued === null) lines.push(line);
    continued = continues ? line : null;
  }
  return lines;
}

function tokenize(text) {
  return text.replace(/["']/gu, "").replace(/&&|\|\||;|`/gu, " $& ").split(/\s+/u).filter((token) => token !== "");
}

const scriptPath = (token) => (TEST_FILE.test(token) ? undefined : REPOSITORY_SCRIPT.exec(token)?.[1]);

function splitCommands(tokens) {
  const commands = [[]];
  for (const [index, token] of tokens.entries()) {
    const startsCommand = RUNNERS.has(token) || (tokens[index - 1] === CODE_MARK && scriptPath(token) !== undefined);
    if (COMMAND_END.has(token) || startsCommand) commands.push([]);
    if (!COMMAND_END.has(token)) commands.at(-1).push(token);
  }
  return commands;
}

function leadingWords(tokens) {
  const end = tokens.findIndex((token) => !WORD.test(token) || TEST_FILE.test(token));
  return end === -1 ? tokens : tokens.slice(0, end);
}

function programOf(command, packageScripts) {
  const runner = RUNNERS.has(command[0]) ? command[0] : null;
  const rest = runner === null ? command : command.slice(1);
  if (runner === "pnpm") {
    const words = leadingWords(rest.slice(rest.findIndex((token) => WORD.test(token) && token !== "run")));
    const alias = Object.hasOwn(packageScripts, words[0] ?? "") ? splitCommands(tokenize(packageScripts[words[0]])).at(-1) : [];
    return alias.some((token) => scriptPath(token) !== undefined) ? programOf([...alias, ...words.slice(1)], {}) : ["pnpm", ...words].join(" ");
  }
  const scriptIndex = rest.findIndex((token) => scriptPath(token) !== undefined);
  if (scriptIndex !== -1) return [scriptPath(rest[scriptIndex]), ...leadingWords(rest.slice(scriptIndex + 1))].join(" ");
  return runner === null ? null : [runner, ...leadingWords(rest)].join(" ");
}

function numericOptions(command) {
  return command.flatMap((token, index) => {
    const [, name, attached] = OPTION.exec(token) ?? [];
    const value = name === undefined ? undefined : NUMBER.exec(attached ?? command[index + 1] ?? "")?.[0];
    return value === undefined ? [] : [{ name, value }];
  });
}

function optionSettings(text, packageScripts) {
  return splitCommands(tokenize(text)).flatMap((tokens) => {
    const command = programOf(tokens, packageScripts);
    return command === null ? [] : numericOptions(tokens).map((option) => ({ command, ...option }));
  });
}

export function numericCommandSettings(markdown, packageScripts) {
  return logicalLines(markdown).flatMap(({ number, text }) => [
    ...Array.from(text.matchAll(ENVIRONMENT), ([, name, value]) => ({ line: number, command: "", name, value })),
    ...optionSettings(text, packageScripts).map((setting) => ({ line: number, ...setting })),
  ]);
}

const settingKey = ({ command, name }) => `${command} ${name}`;

export function copiedCommandSettings(documents, packageScripts) {
  const settings = [...documents].flatMap(([file, markdown]) => numericCommandSettings(markdown, packageScripts).map((setting) => ({ file, ...setting })));
  const sourcesByKey = Map.groupBy(settings.filter(({ file }) => canBeSource(file)), settingKey);
  return settings
    .filter(({ file }) => isSkillDocument(file))
    .flatMap((setting) => {
      const sources = sourcesByKey.get(settingKey(setting));
      return sources === undefined ? [] : [{ ...setting, sources: sources.map(({ file, line, value }) => ({ file, line, value })) }];
    });
}

export function explainCopiedCommandSetting({ file, line, command, name, value, sources }) {
  const written = command === "" ? `${name}=${value}` : `${command} ${name} ${value}`;
  const places = sources.map((source) => `${source.file}:${source.line}（${source.value}）`).join("、");
  return `${file}:${line} ${written} は ${places} にも書いてある。スキルに数値つきのコマンドを写すと、片方だけ変わって食い違う。` +
    "正本にする文書を1つ決め、もう一方はその見出しへのリンクに置き換える。書式だけを示すときは、値を <回数> のような置き場所にする";
}
