import { cssRules, declarations, isKeyframe, splitTopLevel } from "./css-rules.mjs";

const ENDLESS = /\binfinite\b/u;
const USER_ONLY_PSEUDO = /:(?:hover|active|focus|focus-visible|focus-within)\b/u;
const DOCUMENT_PSEUDO = /::view-transition/u;
const NEGATION = /:not\((?:[^()]|\([^()]*\))*\)/gu;
const SELECTOR_ALTERNATIVES = /:(?:is|where)\(/u;
const COMBINATOR = /^[>+~]$/u;

function compoundStart(prefix) {
  let depth = 0;
  for (let index = prefix.length - 1; index >= 0; index -= 1) {
    const character = prefix[index];
    if (character === ")" || character === "]") depth += 1;
    else if (character === "(" || character === "[") {
      if (depth === 0) return index + 1;
      depth -= 1;
    } else if (depth === 0 && /[\s>+~,]/u.test(character)) return index + 1;
  }
  return 0;
}

function withCompound(choice, compound) {
  return /^[a-zA-Z]/u.test(compound) ? `${choice}|${compound}` : `${choice}${compound}`;
}

function expandAlternatives(selector) {
  const match = SELECTOR_ALTERNATIVES.exec(selector);
  if (match === null) return [selector];
  const start = match.index + match[0].length;
  let depth = 1;
  let end = start;
  while (end < selector.length && depth > 0) {
    if (selector[end] === "(") depth += 1;
    if (selector[end] === ")") depth -= 1;
    end += 1;
  }
  const inner = selector.slice(start, end - 1);
  const prefix = selector.slice(0, match.index);
  const from = compoundStart(prefix);
  return splitTopLevel(inner, /,/u).flatMap((choice) => expandAlternatives(`${prefix.slice(0, from)}${withCompound(choice, prefix.slice(from))}${selector.slice(end)}`));
}

function compoundOf(text) {
  const plain = text.replace(/::?[\w-]+\((?:[^()]|\([^()]*\))*\)/gu, "");
  const attributes = [...plain.matchAll(/\[\s*([\w-]+)/gu)].map((match) => match[1]);
  const named = plain.replace(/\[[^\]]*\]/gu, "");
  const tag = named.match(/(?:^|\|)([a-zA-Z][\w-]*)/u)?.[1] ?? null;
  const classes = [...named.matchAll(/\.(-?[_a-zA-Z][\w-]*)/gu)].map((match) => match[1]);
  return { tag, classes, attributes, named: tag !== null || classes.length > 0 };
}

function selectorChain(selector) {
  const chain = [];
  for (const part of splitTopLevel(selector.replace(/\s*([>+~])(?!=)\s*/gu, " $1 "), /\s/u)) {
    if (COMBINATOR.test(part)) {
      if (chain.length === 0) chain.push({ compound: compoundOf("") });
      chain.at(-1).combinator = part;
    } else chain.push({ compound: compoundOf(part), combinator: " " });
  }
  return chain;
}

function lastValues(declared, property) {
  const value = declared.findLast(([name]) => name === property)?.[1];
  return value === undefined ? null : splitTopLevel(value, /,/u);
}

function repeatsOf(declared) {
  return lastValues(declared, "animation-iteration-count") ?? lastValues(declared, "animation");
}

function hasFiniteAnimation(rule, rules) {
  const animations = lastValues(rule.declared, "animation-name") ?? lastValues(rule.declared, "animation") ?? [];
  const alsoApplied = rules.filter(({ file, selector, conditions }) => file === rule.file && selector === rule.selector && (conditions === "" || conditions === rule.conditions));
  const repeats = lastValues(rule.declared, "animation-iteration-count") ?? alsoApplied.map(({ declared }) => repeatsOf(declared)).findLast((values) => values !== null) ?? [];
  return animations.some((animation, index) => !/^none\b/u.test(animation) && !ENDLESS.test(animation) && !ENDLESS.test(repeats[index % repeats.length] ?? ""));
}

function flatRules(stylesheets) {
  const nested = [];
  const rules = stylesheets.flatMap(({ file, text }) => cssRules(text).filter((rule) => !isKeyframe(rule)).flatMap((rule) => {
    if (rule.conditions.some((condition) => !condition.startsWith("@"))) {
      nested.push(`${file} ${rule.conditions.at(-1)} { ${rule.selectors.join(", ")} }`);
      return [];
    }
    return rule.selectors.map((selector) => ({ file, selector, conditions: rule.conditions.join(" "), declared: declarations(rule.body) }));
  }));
  return { rules, nested };
}

export function animatedSelectors(stylesheets) {
  const { rules, nested } = flatRules(stylesheets);
  const selectors = new Map();
  for (const rule of rules) {
    if (!hasFiniteAnimation(rule, rules)) continue;
    const id = `${rule.file} ${rule.selector}`;
    const alternatives = expandAlternatives(rule.selector).filter((alternative) => !USER_ONLY_PSEUDO.test(alternative.replace(NEGATION, "")) && !DOCUMENT_PSEUDO.test(alternative)).map(selectorChain);
    if (alternatives.length > 0) selectors.set(id, { id, alternatives });
  }
  return { selectors: [...selectors.values()], nested };
}

function matchesCompound(element, { tag, classes, attributes }) {
  if (tag !== null && element.tag !== tag) return false;
  return classes.every((name) => element.classes.has(name)) && attributes.every((name) => element.props.has(name));
}

function ancestorsMatch(element, chain, from, ancestorMayBeInCaller) {
  if (chain.length === 0) return true;
  const { compound, combinator } = chain.at(-1);
  const rest = chain.slice(0, -1);
  if (combinator === "+" || combinator === "~") return ancestorsMatch(element, rest, from, ancestorMayBeInCaller);
  if (combinator === ">") {
    const parent = element.ancestors[from];
    if (parent === undefined) return ancestorMayBeInCaller;
    return matchesCompound(parent, compound) && ancestorsMatch(element, rest, from + 1, ancestorMayBeInCaller);
  }
  for (let index = from; index < element.ancestors.length; index += 1) {
    if (matchesCompound(element.ancestors[index], compound) && ancestorsMatch(element, rest, index + 1, ancestorMayBeInCaller)) return true;
  }
  return ancestorMayBeInCaller;
}

export function matchesSelector(element, { alternatives }) {
  return alternatives.some((chain) => {
    const { compound } = chain.at(-1);
    return matchesCompound(element, compound) && ancestorsMatch(element, chain.slice(0, -1), 0, compound.named && element.component !== null);
  });
}
