import ts from "typescript";

import { calleeName, walk } from "../../scripts/typescript-ast.mjs";
import { cssRules, declarations, splitTopLevel } from "./css-rules.mjs";

export const MARKER = "data-still-on-load";
export const GUARD = "assertStillOnLoad";

const PROJECTION_PROPS = ["layout", "layoutId"];
const ENTRANCE_PROPS = ["initial", "animate", "whileInView"];
const LIST_CALLBACKS = new Set(["map", "flatMap"]);
const KEYFRAMES = "@keyframes ";
const COMPONENT_NAME = /^[A-Z]/u;
const CLASS_TOKEN = /^-?[_a-zA-Z][\w-]*$/u;
const ANIMATION_PROPERTIES = new Set(["animation", "animation-name"]);
const COUNT_PROPERTIES = new Set(["animation", "animation-iteration-count"]);
const PASS_THROUGH_OPERATORS = new Set([ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken]);

function parse(file, text) {
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.JS;
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
}

function unwrap(expression) {
  let current = expression;
  while (ts.isParenthesizedExpression(current) || ts.isAsExpression(current) || ts.isSatisfiesExpression(current)) current = current.expression;
  return current;
}

function openingOf(node) {
  if (ts.isJsxElement(node)) return node.openingElement;
  if (ts.isJsxSelfClosingElement(node)) return node;
  return null;
}

function tagOf(opening) {
  const name = opening.tagName;
  if (ts.isPropertyAccessExpression(name) && ts.isIdentifier(name.expression) && name.expression.text === "motion") {
    return { kind: "motion", name: `motion.${name.name.text}`, tag: name.name.text };
  }
  const text = name.getText();
  if (COMPONENT_NAME.test(text)) return { kind: "component", name: text, tag: null };
  return { kind: "intrinsic", name: text, tag: text };
}

function attribute(opening, name) {
  return opening.attributes.properties.find((property) => ts.isJsxAttribute(property) && property.name.getText() === name) ?? null;
}

function literalValue(initializer) {
  if (initializer === undefined) return { literal: true, value: true };
  if (ts.isStringLiteral(initializer)) return { literal: true, value: initializer.text };
  if (!ts.isJsxExpression(initializer) || initializer.expression === undefined) return { literal: false };
  const expression = unwrap(initializer.expression);
  if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) return { literal: true, value: expression.text };
  if (expression.kind === ts.SyntaxKind.TrueKeyword) return { literal: true, value: true };
  if (expression.kind === ts.SyntaxKind.FalseKeyword) return { literal: true, value: false };
  return { literal: false };
}

function constObject(source, name) {
  let found = null;
  walk(source, (node) => {
    if (found === null && ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name && node.initializer !== undefined) {
      const value = unwrap(node.initializer);
      if (ts.isObjectLiteralExpression(value)) found = value;
    }
  });
  return found;
}

function spreadProps(opening, source) {
  const names = new Set();
  for (const property of opening.attributes.properties) {
    if (!ts.isJsxSpreadAttribute(property)) continue;
    const spread = unwrap(property.expression);
    const object = ts.isObjectLiteralExpression(spread) ? spread : ts.isIdentifier(spread) ? constObject(source, spread.text) : null;
    if (object === null || object.properties.some((member) => !member.name)) return null;
    for (const member of object.properties) names.add(member.name.getText());
  }
  return names;
}

function classTokens(opening) {
  const className = attribute(opening, "className");
  if (className?.initializer === undefined) return new Set();
  const fragments = [];
  walk(className.initializer, (node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) fragments.push(node.text);
    if (ts.isTemplateExpression(node)) fragments.push(node.head.text, ...node.templateSpans.map((span) => span.literal.text));
  });
  return new Set(fragments.flatMap((fragment) => fragment.split(/\s+/u)).filter((token) => CLASS_TOKEN.test(token)));
}

function attributeNames(opening) {
  return new Set(opening.attributes.properties.filter(ts.isJsxAttribute).map((property) => property.name.getText()));
}

function describe(opening) {
  return { ...tagOf(opening), classes: classTokens(opening), attributes: attributeNames(opening) };
}

function componentNameOf(node) {
  if (ts.isFunctionDeclaration(node) && node.name && COMPONENT_NAME.test(node.name.text)) return node.name.text;
  if ((ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name) && COMPONENT_NAME.test(node.parent.name.text)) {
    return node.parent.name.text;
  }
  return null;
}

function elementsOf(file, text) {
  const source = parse(file, text);
  const elements = [];
  walk(source, (node) => {
    const opening = openingOf(node);
    if (opening === null) return;
    const ancestors = [];
    let component = null;
    for (let current = node.parent; current !== undefined; current = current.parent) {
      const outer = openingOf(current);
      if (outer !== null) ancestors.push(outer);
      if (component === null) component = componentNameOf(current);
    }
    const { line } = source.getLineAndCharacterOfPosition(opening.getStart());
    elements.push({ file, line: line + 1, source, opening, ancestors, component, ...describe(opening) });
  });
  return elements;
}

function compoundOf(text) {
  const attributes = [...text.matchAll(/\[\s*([\w-]+)/gu)].map((match) => match[1]);
  const plain = text
    .replace(/::?[\w-]+\((?:[^()]|\([^()]*\))*\)/gu, "")
    .replace(/\[[^\]]*\]/gu, "")
    .replace(/::?[\w-]+/gu, "");
  const tag = plain.match(/^[a-zA-Z][\w-]*/u)?.[0] ?? null;
  const classes = [...plain.matchAll(/\.(-?[_a-zA-Z][\w-]*)/gu)].map((match) => match[1]);
  return { tag, classes, attributes };
}

function animatedSelectors(stylesheets) {
  const rules = stylesheets.flatMap(({ file, text }) => cssRules(text)
    .filter((rule) => !rule.conditions.some((condition) => condition.startsWith(KEYFRAMES)))
    .flatMap((rule) => rule.selectors.map((selector) => ({ file, selector, declared: declarations(rule.body) }))));
  const endless = new Set(rules
    .filter(({ declared }) => declared.some(([property, value]) => COUNT_PROPERTIES.has(property) && /\binfinite\b/u.test(value)))
    .map(({ file, selector }) => `${file} ${selector}`));
  const animated = new Map();
  for (const { file, selector, declared } of rules) {
    const id = `${file} ${selector}`;
    if (endless.has(id) || animated.has(id)) continue;
    if (!declared.some(([property, value]) => ANIMATION_PROPERTIES.has(property) && !/^none\b/u.test(value))) continue;
    animated.set(id, { id, file, selector, compounds: splitTopLevel(selector, /[\s>+~]/u).map(compoundOf) });
  }
  return [...animated.values()];
}

function matchesCompound(element, { tag, classes, attributes }) {
  if (tag !== null && element.tag !== tag) return false;
  return classes.every((name) => element.classes.has(name)) && attributes.every((name) => element.attributes.has(name));
}

const specific = (compound) => compound.tag !== null || compound.classes.length > 0;

function matchesSelector(element, { compounds }) {
  const target = compounds.at(-1);
  if (target === undefined || !specific(target) || !matchesCompound(element, target)) return false;
  const ancestors = element.ancestors.map(describe);
  let index = 0;
  for (const compound of compounds.slice(0, -1).reverse()) {
    if (!specific(compound)) continue;
    const found = ancestors.slice(index).findIndex((ancestor) => matchesCompound(ancestor, compound));
    if (found === -1) return element.component !== null;
    index += found + 1;
  }
  return true;
}

function listItem(opening) {
  if (attribute(opening, "key") === null) return false;
  let node = ts.isJsxSelfClosingElement(opening) ? opening : opening.parent;
  for (let parent = node.parent; parent !== undefined; node = parent, parent = parent.parent) {
    if (ts.isArrayLiteralExpression(parent)) return true;
    if ((ts.isArrowFunction(parent) || ts.isFunctionExpression(parent)) && ts.isCallExpression(parent.parent)) {
      return parent.parent.arguments.includes(parent) && LIST_CALLBACKS.has(calleeName(parent.parent.expression));
    }
    const passes = ts.isParenthesizedExpression(parent) || ts.isConditionalExpression(parent) || ts.isReturnStatement(parent) || ts.isBlock(parent)
      || ts.isArrowFunction(parent) || ts.isFunctionExpression(parent) || ts.isIfStatement(parent) || ts.isJsxExpression(parent)
      || (ts.isBinaryExpression(parent) && PASS_THROUGH_OPERATORS.has(parent.operatorToken.kind));
    if (!passes) return false;
  }
  return false;
}

function inKeyedList(element, usages, seen = new Set()) {
  if (listItem(element.opening) || element.ancestors.some(listItem)) return true;
  if (element.component === null || seen.has(element.component)) return false;
  seen.add(element.component);
  return (usages.get(element.component) ?? []).some((usage) => inKeyedList(usage, usages, seen));
}

function entranceProps(element) {
  const spread = spreadProps(element.opening, element.source);
  if (spread === null) return ["展開した props"];
  return ENTRANCE_PROPS.filter((name) => {
    const found = attribute(element.opening, name);
    if (found === null) return spread.has(name);
    return !(name === "initial" && literalValue(found.initializer).value === false);
  });
}

function siteReasons(element, usages, selectors, exempt) {
  const reasons = [];
  if (element.kind === "motion") {
    const projection = PROJECTION_PROPS.filter((name) => attribute(element.opening, name) !== null);
    if (projection.length > 0) reasons.push(`motion の ${projection.join("・")}`);
  }
  const entrance = element.kind === "motion" ? entranceProps(element) : [];
  const css = selectors.filter((selector) => !exempt.has(selector.id) && matchesSelector(element, selector));
  if ((entrance.length > 0 || css.length > 0) && inKeyedList(element, usages)) {
    if (entrance.length > 0) reasons.push(`key 付きの行の motion の ${entrance.join("・")}`);
    if (css.length > 0) reasons.push(`key 付きの行の CSS animation（${css.map(({ id }) => id).join("、")}）`);
  }
  return reasons;
}

function markerOf(element) {
  const found = attribute(element.opening, MARKER);
  if (found === null) return { kind: "missing" };
  const { literal, value } = literalValue(found.initializer);
  return literal && typeof value === "string" && value !== "" ? { kind: "named", name: value } : { kind: "dynamic" };
}

export function stillOnLoadSites({ sources, stylesheets, exempt = [] }) {
  const elements = sources.flatMap(({ file, text }) => elementsOf(file, text));
  const usages = new Map();
  for (const element of elements) {
    if (element.kind === "component") usages.set(element.name, [...(usages.get(element.name) ?? []), element]);
  }
  const selectors = animatedSelectors(stylesheets);
  const exempted = new Set(exempt.map(({ file, selector }) => `${file} ${selector}`));
  const sites = elements.flatMap((element) => {
    const reasons = siteReasons(element, usages, selectors, exempted);
    return reasons.length > 0 ? [{ element, reasons, marker: markerOf(element) }] : [];
  });
  const markers = new Set(elements.map(markerOf).filter((marker) => marker.kind === "named").map(({ name }) => name));
  const unusedExempt = exempt.filter(({ file, selector }) => !selectors.some((candidate) => candidate.id === `${file} ${selector}`));
  return { sites, markers, unusedExempt };
}

export function guardedNames(scenarios) {
  const names = new Map();
  for (const { file, text } of scenarios) {
    walk(parse(file, text), (node) => {
      if (!ts.isCallExpression(node) || calleeName(node.expression) !== GUARD) return;
      const name = node.arguments[1];
      const known = name !== undefined && (ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name));
      const key = known ? name.text : null;
      names.set(key, [...(names.get(key) ?? []), file]);
    });
  }
  return names;
}

function where(element) {
  return `${element.file}:${element.line} <${element.name}>`;
}

export function stillOnLoadProblems({ sources, stylesheets, scenarios, exempt = [] }) {
  const { sites, markers, unusedExempt } = stillOnLoadSites({ sources, stylesheets, exempt });
  const guarded = guardedNames(scenarios);
  const problems = [];
  for (const { element, reasons, marker } of sites) {
    const layout = attribute(element.opening, "layout");
    const fixedLayout = layout === null ? null : literalValue(layout.initializer);
    if (element.kind === "motion" && fixedLayout?.literal && fixedLayout.value !== false) {
      problems.push(`${where(element)}: layout を条件なしで付けている。並べ替えの動きは本人の操作で並びが変わるときだけ有効にし、データの読み込みや再描画では false にする（HIRANO-711）`);
    }
    if (marker.kind !== "named") {
      problems.push(`${where(element)}: ${reasons.join(" / ")} があるのに ${MARKER}="<名前>" の印（文字列そのまま）がない。印を付け、drive シナリオで ${GUARD}(page, "<名前>", …) を呼んで、再読み込み直後とデータの読み込み完了で1フレームも動かないことを確かめる（HIRANO-787）`);
    } else if (!guarded.has(marker.name)) {
      problems.push(`${where(element)}: ${MARKER}="${marker.name}" を再読み込みで確かめる drive シナリオがない。support/motion.mjs の ${GUARD}(page, "${marker.name}", { load, loaded }) を呼ぶ（HIRANO-787）`);
    }
  }
  for (const [name, files] of guarded) {
    if (name === null) problems.push(`${files.join("、")}: ${GUARD} の2番目の引数は ${MARKER} の名前を文字列そのままで渡す`);
    else if (!markers.has(name)) problems.push(`${files.join("、")}: ${GUARD} の "${name}" に当たる ${MARKER} の印が client にない`);
  }
  for (const { file, selector } of unusedExempt) problems.push(`除外の ${file} ${selector} は動きのある CSS の規則に当たらない。除外から外す`);
  return problems;
}
