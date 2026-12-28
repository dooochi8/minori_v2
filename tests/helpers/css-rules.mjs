export function splitTopLevel(text, separator) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const character of text) {
    if (character === "(" || character === "[") depth += 1;
    if (character === ")" || character === "]") depth -= 1;
    if (depth === 0 && separator.test(character)) {
      parts.push(current.trim());
      current = "";
    } else current += character;
  }
  parts.push(current.trim());
  return parts.filter(Boolean);
}

const lastStatement = (prelude) => prelude.slice(prelude.lastIndexOf(";") + 1).trim();

export function cssRules(source) {
  const text = source.replace(/\/\*[\s\S]*?\*\//gu, "");
  const rules = [];
  const blocks = [];
  let prelude = "";
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === "{") {
      const end = text.indexOf("}", index);
      const nextOpen = text.indexOf("{", index + 1);
      if (nextOpen !== -1 && nextOpen < end) {
        blocks.push(lastStatement(prelude));
        prelude = "";
        continue;
      }
      rules.push({ selectors: splitTopLevel(lastStatement(prelude), /,/u), body: text.slice(index + 1, end), order: rules.length, conditions: [...blocks] });
      prelude = "";
      index = end;
    } else if (character === "}") {
      blocks.pop();
      prelude = "";
    } else prelude += character;
  }
  return rules;
}

export function declarations(body) {
  return splitTopLevel(body, /;/u).map((line) => {
    const index = line.indexOf(":");
    return [line.slice(0, index).trim(), line.slice(index + 1).trim()];
  });
}

export const KEYFRAMES = "@keyframes ";

export const isKeyframe = (rule) => rule.conditions.some((condition) => condition.startsWith(KEYFRAMES));
