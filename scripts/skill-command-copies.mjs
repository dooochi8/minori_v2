const SKILL_DOCUMENT = /^\.(?:agents|cursor)\/skills\//u;
const PAST_RECORD = /^docs\/(?:harness\/mistakes\.md$|verification\/)/u;
const RUNNERS = new Set(["pnpm", "node", "python3", "bash", "sh"]);
const COMMAND_END = new Set(["&&", "||", "&", ";", "|"]);
const PROSE = "`";
const PROSE_OR_MARKUP = /[^\x20-\x7e\s]+|[`()*]|[.,:]+(?=\s|$)/gu;
const REPOSITORY_SCRIPT = /^(?:\.{1,2}\/)*((?:scripts|apps|packages|poc|\.agents)\/[\w./-]+)$/u;
const WORD = /^[\w.][\w./:-]*$/u;
const OPTION = /^(--?[A-Za-z][\w-]*)(?:=(.*))?$/u;
const ENVIRONMENT = /^([A-Z][A-Z0-9]*_[A-Z0-9_]*)=(.*)$/u;
const NUMBER = /^(["']?)(-?\d[\w.:/-]*)\1$/u;

export const isSkillDocument = (file) => SKILL_DOCUMENT.test(file);
const canBeSource = (file) => !isSkillDocument(file) && !PAST_RECORD.test(file);

function tokenize(text) {
  return text
    .replace(PROSE_OR_MARKUP, ` ${PROSE} `)
    .replace(/&&|\|\||;|\\\|/gu, (end) => ` ${end.replace("\\", "")} `)
    .split(/\s+/u)
    .filter((token) => token !== "");
}

function splitCommands(tokens) {
  const commands = [[]];
  for (const [index, token] of tokens.entries()) {
    const startsAfterProse = tokens[index - 1] === PROSE && !token.startsWith("-") && /\w/u.test(token);
    if (COMMAND_END.has(token) || RUNNERS.has(token) || startsAfterProse) commands.push([]);
    commands.at(-1).push(token);
  }
  return commands;
}

function dropUntil(tokens, matches) {
  const start = tokens.findIndex(matches);
  return start === -1 ? [] : tokens.slice(start);
}

function programOf(command, packageScripts) {
  const [runner, ...rest] = dropUntil(command, (token) => WORD.test(token));
  if (runner === "pnpm") {
    const [name, ...words] = dropUntil(rest, (token) => !token.startsWith("-") && token !== "run");
    if (!Object.hasOwn(packageScripts, name ?? "")) return null;
    return programOf([...splitCommands(tokenize(packageScripts[name])).at(-1), ...words], {});
  }
  const [script = "", ...words] = RUNNERS.has(runner) ? dropUntil(rest, (token) => !token.startsWith("-")) : [runner, ...rest];
  const path = REPOSITORY_SCRIPT.exec(script)?.[1];
  const end = words.findIndex((word) => !WORD.test(word));
  return path === undefined ? null : [path, ...(end === -1 ? words : words.slice(0, end))].join(" ");
}

function commandSettings(tokens, packageScripts) {
  const command = programOf(tokens, packageScripts);
  return tokens.flatMap((token, index) => {
    const [, variable, assigned = ""] = ENVIRONMENT.exec(token) ?? [];
    const [, option, attached = tokens[index + 1] ?? ""] = OPTION.exec(token) ?? [];
    const value = NUMBER.exec(variable === undefined ? attached : assigned)?.[2];
    if (value === undefined) return [];
    if (variable !== undefined) return [{ command: "", name: variable, value }];
    return option === undefined || command === null ? [] : [{ command, name: option, value }];
  });
}

export function numericCommandSettings(markdown, packageScripts) {
  let next = 1;
  return markdown.split(/(?<!\\)\n/u).flatMap((written) => {
    const line = next;
    next += written.split("\n").length;
    return splitCommands(tokenize(written.replaceAll("\\\n", " "))).flatMap((command) => commandSettings(command, packageScripts).map((setting) => ({ line, ...setting })));
  });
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
    "正本を1つ決め、もう一方（スキルが正本なら文書の側）をその見出しへのリンクに置き換える。書式だけを示すときは、値を <回数> のような置き場所にする";
}
