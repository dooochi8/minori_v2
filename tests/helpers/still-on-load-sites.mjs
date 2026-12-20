import ts from "typescript";

import { calleeName, walk, withoutTransparentWrappers } from "../../scripts/typescript-ast.mjs";
import { cssRules, declarations, isKeyframe, splitTopLevel } from "./css-rules.mjs";

export const MARKER = "data-still-on-load";
export const GUARD = "assertStillOnLoad";

const MOTION_MODULES = new Set(["motion/react", "motion/react-m", "framer-motion", "framer-motion/m"]);
const MOTION_FACTORIES = new Set(["motion", "m"]);
const PROJECTION_PROPS = ["layout", "layoutId"];
const ENTRANCE_PROPS = ["initial", "animate", "whileInView", "variants"];
const COMPONENT_NAME = /^[A-Z]/u;
const CLASS_TOKEN = /^-?[_a-zA-Z][\w-]*$/u;
const ANIMATION_PROPERTIES = new Set(["animation", "animation-name"]);
const COUNT_PROPERTIES = new Set(["animation", "animation-iteration-count"]);
const STYLE_ANIMATION_KEYS = new Set(["animation", "animationName"]);
const USER_ONLY_PSEUDO = /:(?:hover|active|focus|focus-visible|focus-within)\b/u;
const SELECTOR_ALTERNATIVES = /:(?:is|where)\(/u;
const PASS_THROUGH_KINDS = new Set([
  ts.SyntaxKind.ParenthesizedExpression,
  ts.SyntaxKind.ConditionalExpression,
  ts.SyntaxKind.AsExpression,
  ts.SyntaxKind.SatisfiesExpression,
  ts.SyntaxKind.NonNullExpression,
  ts.SyntaxKind.JsxExpression,
  ts.SyntaxKind.Block,
  ts.SyntaxKind.IfStatement,
]);
const PASS_THROUGH_OPERATORS = new Set([ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken]);

function parse(file, text) {
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.JS;
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
}

function openingOf(node) {
  if (ts.isJsxElement(node)) return node.openingElement;
  if (ts.isJsxSelfClosingElement(node)) return node;
  return null;
}

function constInitializers(source) {
  const values = new Map();
  walk(source, (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined && ts.isVariableDeclarationList(node.parent)
      && (node.parent.flags & ts.NodeFlags.Const) !== 0) {
      values.set(node.name.text, withoutTransparentWrappers(node.initializer));
    }
  });
  return values;
}

function motionBindings(source, constants) {
  const factories = new Set();
  const namespaces = new Set();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !MOTION_MODULES.has(statement.moduleSpecifier.text)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings !== undefined && ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text);
    if (bindings !== undefined && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        if (MOTION_FACTORIES.has((element.propertyName ?? element.name).text)) factories.add(element.name.text);
      }
    }
  }
  const isFactory = (expression) => (ts.isIdentifier(expression) && factories.has(expression.text))
    || (ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression) && namespaces.has(expression.expression.text)
      && MOTION_FACTORIES.has(expression.name.text));
  const components = new Set();
  for (const [name, value] of constants) {
    if (!ts.isCallExpression(value)) continue;
    const callee = withoutTransparentWrappers(value.expression);
    if (isFactory(callee) || (ts.isPropertyAccessExpression(callee) && callee.name.text === "create" && isFactory(callee.expression))) components.add(name);
  }
  return { isFactory, components };
}

function tagOf(opening, file) {
  const name = opening.tagName;
  if (ts.isPropertyAccessExpression(name) && file.motion.isFactory(name.expression)) {
    return { kind: "motion", name: name.getText(), tag: name.name.text };
  }
  const text = name.getText();
  if (ts.isIdentifier(name) && file.motion.components.has(text)) return { kind: "motion", name: text, tag: null };
  if (COMPONENT_NAME.test(text) || text.includes(".")) return { kind: "component", name: text, tag: null };
  return { kind: "intrinsic", name: text, tag: text };
}

function attribute(opening, name) {
  return opening.attributes.properties.find((property) => ts.isJsxAttribute(property) && property.name.getText() === name) ?? null;
}

function attributeExpression(found) {
  if (found.initializer === undefined) return ts.factory.createTrue();
  if (ts.isJsxExpression(found.initializer)) return found.initializer.expression === undefined ? null : withoutTransparentWrappers(found.initializer.expression);
  return found.initializer;
}

function stringLiteral(expression) {
  return expression !== null && (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) ? expression.text : null;
}

function resolve(expression, constants, seen = new Set()) {
  if (expression === null || !ts.isIdentifier(expression) || seen.has(expression.text) || !constants.has(expression.text)) return expression;
  seen.add(expression.text);
  return resolve(constants.get(expression.text), constants, seen);
}

function isFalse(expression) {
  return expression !== null && expression.kind === ts.SyntaxKind.FalseKeyword;
}

function alwaysOn(expression, constants) {
  const value = resolve(expression, constants);
  if (value === null) return false;
  if (value.kind === ts.SyntaxKind.TrueKeyword || stringLiteral(value) !== null) return true;
  if (ts.isConditionalExpression(value)) return alwaysOn(withoutTransparentWrappers(value.whenTrue), constants) && alwaysOn(withoutTransparentWrappers(value.whenFalse), constants);
  return false;
}

function spreadObjects(opening, file) {
  const objects = [];
  for (const property of opening.attributes.properties) {
    if (!ts.isJsxSpreadAttribute(property)) continue;
    const value = resolve(withoutTransparentWrappers(property.expression), file.constants);
    if (!ts.isObjectLiteralExpression(value) || value.properties.some((member) => !ts.isPropertyAssignment(member) && !ts.isShorthandPropertyAssignment(member))) return null;
    objects.push(value);
  }
  return objects;
}

function props(opening, file) {
  const spreads = spreadObjects(opening, file);
  const found = new Map();
  for (const object of spreads ?? []) {
    for (const member of object.properties) {
      const value = ts.isPropertyAssignment(member) ? withoutTransparentWrappers(member.initializer) : member.name;
      found.set(member.name.getText().replace(/^["']|["']$/gu, ""), value);
    }
  }
  for (const property of opening.attributes.properties) {
    if (ts.isJsxAttribute(property)) found.set(property.name.getText(), attributeExpression(property));
  }
  return { found, unreadSpread: spreads === null };
}

function classTokens(opening, file) {
  const className = attribute(opening, "className");
  if (className?.initializer === undefined) return new Set();
  const fragments = [];
  walk(className.initializer, (node) => {
    const value = ts.isIdentifier(node) ? resolve(node, file.constants) : node;
    if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) fragments.push(value.text);
    if (ts.isTemplateExpression(value)) fragments.push(value.head.text, ...value.templateSpans.map((span) => span.literal.text));
  });
  return new Set(fragments.flatMap((fragment) => fragment.split(/\s+/u)).filter((token) => CLASS_TOKEN.test(token)));
}

function describe(opening, file) {
  const { found, unreadSpread } = props(opening, file);
  return { opening, ...tagOf(opening, file), props: found, unreadSpread, classes: classTokens(opening, file) };
}

function componentNameOf(node) {
  if (ts.isFunctionDeclaration(node) && node.name && COMPONENT_NAME.test(node.name.text)) return node.name.text;
  if ((ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name) && COMPONENT_NAME.test(node.parent.name.text)) {
    return node.parent.name.text;
  }
  return null;
}

function passesThrough(parent) {
  return PASS_THROUGH_KINDS.has(parent.kind) || (ts.isBinaryExpression(parent) && PASS_THROUGH_OPERATORS.has(parent.operatorToken.kind));
}

function renderedOnce(node) {
  let child = node;
  for (let parent = node.parent; parent !== undefined; child = parent, parent = parent.parent) {
    if (ts.isJsxElement(parent) || ts.isJsxFragment(parent) || ts.isJsxAttribute(parent)) return true;
    if (ts.isReturnStatement(parent)) continue;
    if (ts.isArrowFunction(parent) || ts.isFunctionExpression(parent) || ts.isFunctionDeclaration(parent)) return componentNameOf(parent) !== null && (parent.body === child || ts.isBlock(child));
    if (!passesThrough(parent)) return false;
  }
  return false;
}

function listItem(element) {
  return element.props.has("key") && !renderedOnce(element.opening.parent && ts.isJsxElement(element.opening.parent) ? element.opening.parent : element.opening);
}

function elementsOf(file) {
  const elements = [];
  walk(file.source, (node) => {
    const opening = openingOf(node);
    if (opening === null) return;
    const ancestors = [];
    let component = null;
    for (let current = node.parent; current !== undefined; current = current.parent) {
      const outer = openingOf(current);
      if (outer !== null) ancestors.push(describe(outer, file));
      if (component === null) component = componentNameOf(current);
    }
    const { line } = file.source.getLineAndCharacterOfPosition(opening.getStart());
    const self = describe(opening, file);
    elements.push({ ...self, file: file.name, line: line + 1, constants: file.constants, ancestors, component, marker: markerOf(self) });
  });
  return elements;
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
  return splitTopLevel(inner, /,/u).flatMap((choice) => expandAlternatives(`${selector.slice(0, match.index)}${choice}${selector.slice(end)}`));
}

function compoundOf(text) {
  const attributes = [...text.matchAll(/\[\s*([\w-]+)/gu)].map((match) => match[1]);
  const plain = text
    .replace(/::?[\w-]+\((?:[^()]|\([^()]*\))*\)/gu, "")
    .replace(/\[[^\]]*\]/gu, "")
    .replace(/::?[\w-]+/gu, "");
  const tag = plain.match(/^[a-zA-Z][\w-]*/u)?.[0] ?? null;
  const classes = [...plain.matchAll(/\.(-?[_a-zA-Z][\w-]*)/gu)].map((match) => match[1]);
  return { tag, classes, attributes, named: tag !== null || classes.length > 0 };
}

function selectorChain(selector) {
  const chain = [];
  let current = "";
  let depth = 0;
  let combinator = null;
  const close = () => {
    if (current.trim() === "") return;
    chain.push({ compound: compoundOf(current.trim()), combinator: null });
    current = "";
  };
  for (const character of selector) {
    if (character === "(" || character === "[") depth += 1;
    if (character === ")" || character === "]") depth -= 1;
    if (depth === 0 && /[\s>+~]/u.test(character)) {
      close();
      if (character !== " " || combinator === null) combinator = character.trim() === "" ? " " : character;
      continue;
    }
    if (combinator !== null && chain.length > 0) chain.at(-1).combinator = combinator;
    combinator = null;
    current += character;
  }
  close();
  return chain;
}

function stylesheetRules(stylesheets) {
  const nested = [];
  const rules = stylesheets.flatMap(({ file, text }) => cssRules(text).filter((rule) => !isKeyframe(rule)).flatMap((rule) => {
    if (rule.conditions.some((condition) => !condition.startsWith("@"))) {
      nested.push(`${file} ${rule.conditions.at(-1)} { ${rule.selectors.join(", ")} }`);
      return [];
    }
    return rule.selectors.map((selector) => ({ file, selector, declared: declarations(rule.body) }));
  }));
  return { rules, nested };
}

function animatedSelectors(rules) {
  const endless = new Set(rules
    .filter(({ declared }) => declared.some(([property, value]) => COUNT_PROPERTIES.has(property) && /\binfinite\b/u.test(value)))
    .map(({ file, selector }) => `${file} ${selector}`));
  const animated = new Map();
  for (const { file, selector, declared } of rules) {
    const id = `${file} ${selector}`;
    if (endless.has(id) || animated.has(id) || USER_ONLY_PSEUDO.test(selector)) continue;
    if (!declared.some(([property, value]) => ANIMATION_PROPERTIES.has(property) && !/^none\b/u.test(value))) continue;
    const alternatives = expandAlternatives(selector).map(selectorChain);
    animated.set(id, { id, file, selector, alternatives });
  }
  return [...animated.values()];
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

function matchesChain(element, chain) {
  const target = chain.at(-1);
  if (target === undefined || !matchesCompound(element, target.compound)) return false;
  const ancestorMayBeInCaller = target.compound.named && element.component !== null;
  return ancestorsMatch(element, chain.slice(0, -1), 0, ancestorMayBeInCaller);
}

function inKeyedList(element, usages, seen = new Set()) {
  if (listItem(element) || element.ancestors.some(listItem)) return true;
  if (element.component === null || seen.has(element.component)) return false;
  seen.add(element.component);
  return (usages.get(element.component) ?? []).some((usage) => inKeyedList(usage, usages, seen));
}

function inlineAnimation(element) {
  const style = resolve(element.props.get("style") ?? null, element.constants);
  return style !== null && ts.isObjectLiteralExpression(style)
    && style.properties.some((member) => member.name !== undefined && STYLE_ANIMATION_KEYS.has(member.name.getText().replace(/^["']|["']$/gu, "")));
}

function judge(element, usages, selectors) {
  const findings = [];
  if (element.kind === "motion") {
    const projection = PROJECTION_PROPS.filter((name) => element.props.has(name) && !isFalse(resolve(element.props.get(name), element.constants)));
    const layout = element.props.get("layout");
    if (projection.length > 0) findings.push({ kind: "projection", props: projection, fixedLayout: layout !== undefined && alwaysOn(layout, element.constants) });
    if (element.unreadSpread) findings.push({ kind: "unread-spread" });
  }
  const entrance = element.kind !== "motion" ? [] : ENTRANCE_PROPS.filter((name) => element.props.has(name)
    && !(name === "initial" && isFalse(resolve(element.props.get(name), element.constants))));
  const css = selectors.filter((selector) => selector.alternatives.some((chain) => matchesChain(element, chain))).map(({ id }) => id);
  if (inlineAnimation(element)) css.push("style の animation");
  if ((entrance.length > 0 || css.length > 0) && inKeyedList(element, usages)) {
    if (entrance.length > 0) findings.push({ kind: "entrance", props: entrance });
    if (css.length > 0) findings.push({ kind: "css", ids: css });
  }
  return findings;
}

function markerOf(element) {
  if (!element.props.has(MARKER)) return { kind: "missing" };
  const name = stringLiteral(element.props.get(MARKER));
  return name === null || name === "" ? { kind: "dynamic" } : { kind: "named", name };
}

export function stillOnLoadSites({ sources, stylesheets, exempt = [] }) {
  const elements = sources.flatMap(({ file, text }) => {
    const source = parse(file, text);
    const constants = constInitializers(source);
    return elementsOf({ name: file, source, constants, motion: motionBindings(source, constants) });
  });
  const usages = new Map();
  for (const element of elements) {
    if (element.kind === "component") usages.set(element.name, [...(usages.get(element.name) ?? []), element]);
  }
  const { rules, nested } = stylesheetRules(stylesheets);
  const exempted = new Set(exempt.map(({ file, selector }) => `${file} ${selector}`));
  const all = animatedSelectors(rules);
  const selectors = all.filter(({ id }) => !exempted.has(id));
  const sites = elements.flatMap((element) => {
    const findings = judge(element, usages, selectors);
    return findings.length > 0 ? [{ element, findings, marker: element.marker }] : [];
  });
  const markers = new Set(elements.filter(({ marker }) => marker.kind === "named").map(({ marker }) => marker.name));
  const unusedExempt = exempt.filter(({ file, selector }) => !all.some(({ id }) => id === `${file} ${selector}`));
  return { sites, markers, unusedExempt, nested };
}

export function guardedNames(scenarios) {
  const named = new Map();
  const unnamed = [];
  for (const { file, text } of scenarios) {
    walk(parse(file, text), (node) => {
      if (!ts.isCallExpression(node) || calleeName(node.expression) !== GUARD) return;
      const name = node.arguments[1] === undefined ? null : stringLiteral(node.arguments[1]);
      if (name === null) unnamed.push(file);
      else named.set(name, [...(named.get(name) ?? []), file]);
    });
  }
  return { named, unnamed };
}

const FINDING_TEXT = {
  projection: ({ props: names }) => `motion の ${names.join("・")}`,
  "unread-spread": () => "motion に中身を読めない展開した props（layout や入りを隠せる）",
  entrance: ({ props: names }) => `key 付きの行の motion の ${names.join("・")}`,
  css: ({ ids }) => `key 付きの行の CSS animation（${ids.join("、")}）`,
};

function where(element) {
  return `${element.file}:${element.line} <${element.name}>`;
}

export function stillOnLoadProblems({ sources, stylesheets, scenarios, exempt = [] }) {
  const { sites, markers, unusedExempt, nested } = stillOnLoadSites({ sources, stylesheets, exempt });
  const guarded = guardedNames(scenarios);
  const problems = [];
  for (const { element, findings, marker } of sites) {
    if (findings.some((finding) => finding.kind === "projection" && finding.fixedLayout)) {
      problems.push(`${where(element)}: layout を条件なしで付けている。並べ替えの動きは本人の操作で並びが変わるときだけ有効にし、データの読み込みや再描画では false にする（HIRANO-711）`);
    }
    const reasons = findings.map((finding) => FINDING_TEXT[finding.kind](finding)).join(" / ");
    if (marker.kind !== "named") {
      problems.push(`${where(element)}: ${reasons} があるのに ${MARKER}="<名前>" の印（文字列そのまま）がない。印を付け、drive シナリオで ${GUARD}(page, "<名前>", …) を呼んで、再読み込み直後とデータの読み込み完了で1フレームも動かないことを確かめる（HIRANO-787）`);
    } else if (!guarded.named.has(marker.name)) {
      problems.push(`${where(element)}: ${MARKER}="${marker.name}" を再読み込みで確かめる drive シナリオがない。support/motion.mjs の ${GUARD}(page, "${marker.name}", { load, loaded }) を呼ぶ（HIRANO-787）`);
    }
  }
  for (const file of guarded.unnamed) problems.push(`${file}: ${GUARD} の2番目の引数は ${MARKER} の名前を文字列そのままで渡す`);
  for (const [name, files] of guarded.named) {
    if (!markers.has(name)) problems.push(`${files.join("、")}: ${GUARD} の "${name}" に当たる ${MARKER} の印が client にない`);
  }
  for (const rule of nested) problems.push(`${rule}: CSS のネストは検査が読めない。平らな規則に書く`);
  for (const { file, selector } of unusedExempt) problems.push(`除外の ${file} ${selector} は動きのある CSS の規則に当たらない。除外から外す`);
  return problems;
}
