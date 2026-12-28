import ts from "typescript";

import { SHORT_CIRCUIT_OPERATORS, calleeName, constInitializer, declarationOf, isFunctionLike, lineOf, parseSource, singleFileChecker, walk, withoutTransparentWrappers } from "../../scripts/typescript-ast.mjs";
import { animatedSelectors, matchesSelector } from "./animated-selectors.mjs";

export const MARKER = "data-still-on-load";
export const GUARD = "assertStillOnLoad";

const MOTION_PACKAGE = /^(?:framer-)?motion(?:\/|$)/u;
const ELEMENT_MODULES = new Set(["motion/react-m", "motion/react-client", "framer-motion/m", "framer-motion/client", "framer-motion/async-client"]);
const MOTION_FACTORIES = new Set(["motion", "m"]);
const REORDER_TAGS = new Map([["Item", "li"], ["Group", "ul"]]);
const COMPONENT_WRAPPERS = new Set(["memo", "forwardRef"]);
const PROJECTION_PROPS = ["layout", "layoutId"];
const ENTRANCE_PROPS = ["initial", "animate", "whileInView", "variants"];
const COMPONENT_NAME = /^[A-Z]/u;
const DEFAULT_COMPONENT = "default";
const CLASS_TOKEN = /^-?[_a-zA-Z][\w-]*$/u;
const STYLE_ANIMATION_KEYS = new Set(["animation", "animationName"]);
const PASS_THROUGH_KINDS = new Set([
  ts.SyntaxKind.ParenthesizedExpression,
  ts.SyntaxKind.ConditionalExpression,
  ts.SyntaxKind.AsExpression,
  ts.SyntaxKind.SatisfiesExpression,
  ts.SyntaxKind.NonNullExpression,
  ts.SyntaxKind.JsxExpression,
  ts.SyntaxKind.ReturnStatement,
  ts.SyntaxKind.Block,
  ts.SyntaxKind.IfStatement,
  ts.SyntaxKind.SwitchStatement,
  ts.SyntaxKind.CaseBlock,
  ts.SyntaxKind.CaseClause,
  ts.SyntaxKind.DefaultClause,
  ts.SyntaxKind.TryStatement,
  ts.SyntaxKind.CatchClause,
]);

function openingOf(node) {
  if (ts.isJsxElement(node)) return node.openingElement;
  if (ts.isJsxSelfClosingElement(node)) return node;
  return null;
}

function chosenValues(expression) {
  if (ts.isConditionalExpression(expression)) return [expression.whenTrue, expression.whenFalse].map((value) => withoutTransparentWrappers(value));
  if (ts.isBinaryExpression(expression) && SHORT_CIRCUIT_OPERATORS.has(expression.operatorToken.kind)) return [expression.left, expression.right].map((value) => withoutTransparentWrappers(value));
  return [expression];
}

function motionMember(owner, name) {
  if (owner?.kind === "package") {
    if (MOTION_FACTORIES.has(name)) return { kind: "factory" };
    return name === "Reorder" ? { kind: "reorder" } : null;
  }
  if (owner?.kind === "reorder" && REORDER_TAGS.has(name)) return { kind: "component", tag: REORDER_TAGS.get(name), slidesByDefault: name === "Item" };
  if (owner?.kind === "factory") return name === "create" ? owner : { kind: "component", tag: name.replace(/^Motion(?=[A-Z])/u, "").toLowerCase() || null };
  return null;
}

function importedMotion(declaration) {
  const statement = ts.findAncestor(declaration, ts.isImportDeclaration);
  if (statement === undefined || !MOTION_PACKAGE.test(statement.moduleSpecifier.text)) return null;
  const whole = { kind: ELEMENT_MODULES.has(statement.moduleSpecifier.text) ? "factory" : "package" };
  return ts.isImportSpecifier(declaration) ? motionMember(whole, (declaration.propertyName ?? declaration.name).text) : whole;
}

function motionValue(expression, checker, seen = new Set()) {
  const target = withoutTransparentWrappers(expression);
  if (ts.isPropertyAccessExpression(target)) return motionMember(motionValue(target.expression, checker, seen), target.name.text);
  if (ts.isElementAccessExpression(target)) return motionMember(motionValue(target.expression, checker, seen), stringLiteral(target.argumentExpression) ?? "");
  const choices = chosenValues(target);
  if (choices.length > 1) return choices.map((choice) => motionValue(choice, checker, seen)).find((value) => value !== null) ?? null;
  if (ts.isCallExpression(target)) {
    if (motionValue(target.expression, checker, seen)?.kind !== "factory") return null;
    return { kind: "component", tag: stringLiteral(target.arguments[0] ?? null) };
  }
  if (!ts.isIdentifier(target)) return null;
  const declaration = declarationOf(checker, target);
  if (declaration === null || seen.has(declaration)) return null;
  seen.add(declaration);
  if (ts.isBindingElement(declaration)) {
    const owner = declaration.parent.parent;
    if (!ts.isVariableDeclaration(owner) || owner.initializer === undefined) return null;
    return motionMember(motionValue(owner.initializer, checker, seen), (declaration.propertyName ?? declaration.name).getText());
  }
  const value = constInitializer(checker, target);
  return value === null ? importedMotion(declaration) : motionValue(value, checker, seen);
}

function componentUsed(name, checker) {
  if (ts.isPropertyAccessExpression(name)) return name.name.text;
  const declaration = declarationOf(checker, name);
  return declaration !== null && ts.isImportSpecifier(declaration) ? (declaration.propertyName ?? declaration.name).text : name.text;
}

function tagOf(opening, checker) {
  const name = opening.tagName;
  const text = name.getText();
  const motion = motionValue(name, checker);
  if (motion?.kind === "component") return { kind: "motion", name: text, tag: motion.tag, slidesByDefault: motion.slidesByDefault === true };
  if (COMPONENT_NAME.test(text) || text.includes(".")) return { kind: "component", name: text, tag: null, uses: componentUsed(name, checker) };
  return { kind: "intrinsic", name: text, tag: text };
}

function attributeExpression({ initializer }) {
  if (initializer === undefined) return ts.factory.createTrue();
  if (!ts.isJsxExpression(initializer)) return initializer;
  return initializer.expression === undefined ? null : withoutTransparentWrappers(initializer.expression);
}

function stringLiteral(expression) {
  return expression !== null && ts.isStringLiteralLike(expression) ? expression.text : null;
}

function resolve(expression, checker, seen = new Set()) {
  if (expression === null || !ts.isIdentifier(expression)) return expression;
  const value = constInitializer(checker, expression);
  if (value === null || seen.has(value)) return expression;
  seen.add(value);
  return resolve(value, checker, seen);
}

function isFalse(expression) {
  return expression !== null && expression.kind === ts.SyntaxKind.FalseKeyword;
}

function alwaysOn(expression, checker) {
  const value = resolve(expression, checker);
  if (value === null) return false;
  if (value.kind === ts.SyntaxKind.TrueKeyword || Boolean(stringLiteral(value))) return true;
  const on = (part) => alwaysOn(withoutTransparentWrappers(part), checker);
  if (ts.isPrefixUnaryExpression(value) && value.operator === ts.SyntaxKind.ExclamationToken) return isFalse(resolve(withoutTransparentWrappers(value.operand), checker));
  if (ts.isConditionalExpression(value)) return on(value.whenTrue) && on(value.whenFalse);
  if (!ts.isBinaryExpression(value)) return false;
  if (value.operatorToken.kind === ts.SyntaxKind.BarBarToken) return on(value.left) || on(value.right);
  return value.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && on(value.left) && on(value.right);
}

function memberName(member) {
  return member.name !== undefined && (ts.isIdentifier(member.name) || ts.isStringLiteralLike(member.name)) ? member.name.text : null;
}

function objectValues(expression, checker) {
  const value = resolve(withoutTransparentWrappers(expression), checker);
  if (!ts.isObjectLiteralExpression(value)) return null;
  const values = [];
  for (const member of value.properties) {
    const name = memberName(member);
    if (name === null || !(ts.isPropertyAssignment(member) || ts.isShorthandPropertyAssignment(member))) return null;
    values.push([name, ts.isPropertyAssignment(member) ? withoutTransparentWrappers(member.initializer) : member.name]);
  }
  return values;
}

function propsOf(opening, checker) {
  const props = new Map();
  let unreadSpread = false;
  for (const property of opening.attributes.properties) {
    if (ts.isJsxAttribute(property)) {
      props.set(property.name.getText(), attributeExpression(property));
      continue;
    }
    const values = objectValues(property.expression, checker);
    if (values === null) unreadSpread = true;
    for (const [name, value] of values ?? []) props.set(name, value);
  }
  return { props, unreadSpread };
}

function classTokens(className, checker) {
  if (!className) return new Set();
  const fragments = [];
  walk(className, (node) => {
    const value = ts.isIdentifier(node) ? resolve(node, checker) : node;
    if (ts.isStringLiteralLike(value)) fragments.push(value.text);
    if (ts.isTemplateExpression(value)) fragments.push(value.head.text, ...value.templateSpans.map((span) => span.literal.text));
    if (ts.isObjectLiteralElementLike(node)) fragments.push(memberName(node) ?? "");
  });
  return new Set(fragments.flatMap((fragment) => fragment.split(/\s+/u)).filter((token) => CLASS_TOKEN.test(token)));
}

function describe(opening, checker) {
  const tag = tagOf(opening, checker);
  const { props, unreadSpread } = propsOf(opening, checker);
  if (tag.slidesByDefault && !props.has("layout")) props.set("layout", ts.factory.createTrue());
  return { opening, ...tag, props, unreadSpread, classes: classTokens(props.get("className"), checker) };
}

function componentNameOf(node) {
  if (!isFunctionLike(node)) return null;
  let value = node;
  while (ts.isCallExpression(value.parent) && value.parent.arguments[0] === value && COMPONENT_WRAPPERS.has(calleeName(value.parent.expression))) value = value.parent;
  if (ts.isExportAssignment(value.parent) || (ts.isFunctionDeclaration(node) && node.name === undefined)) return node.name?.text ?? DEFAULT_COMPONENT;
  const name = ts.isFunctionDeclaration(node) ? node.name : ts.isVariableDeclaration(value.parent) ? value.parent.name : undefined;
  return name !== undefined && ts.isIdentifier(name) && COMPONENT_NAME.test(name.text) ? name.text : null;
}

function wrappedComponent(expression) {
  let value = withoutTransparentWrappers(expression);
  while (ts.isCallExpression(value) && value.arguments.length > 0 && COMPONENT_WRAPPERS.has(calleeName(value.expression))) value = withoutTransparentWrappers(value.arguments[0]);
  return ts.isIdentifier(value) && COMPONENT_NAME.test(value.text) ? value : null;
}

function componentAliases({ source, checker }) {
  const aliases = [];
  walk(source, (node) => {
    if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || !COMPONENT_NAME.test(node.name.text) || node.initializer === undefined) return;
    const wrapped = wrappedComponent(node.initializer);
    if (wrapped !== null) aliases.push({ alias: node.name.text, component: componentUsed(wrapped, checker) });
  });
  return aliases;
}

function passesThrough(node) {
  return PASS_THROUGH_KINDS.has(node.kind) || (ts.isBinaryExpression(node) && SHORT_CIRCUIT_OPERATORS.has(node.operatorToken.kind));
}

function renderedOnce(node) {
  const holder = ts.findAncestor(node.parent, (ancestor) => !passesThrough(ancestor));
  return ts.isJsxElement(holder) || ts.isJsxFragment(holder) || ts.isJsxAttribute(holder) || componentNameOf(holder) !== null;
}

function listItem({ props, opening }) {
  return props.has("key") && !renderedOnce(ts.isJsxOpeningElement(opening) ? opening.parent : opening);
}

function parsed({ file, text }) {
  const source = parseSource(file, text);
  return { file, source, checker: singleFileChecker(source) };
}

function elementsOf({ file, source, checker }) {
  const elements = [];
  walk(source, (node) => {
    const opening = openingOf(node);
    if (opening === null) return;
    const ancestors = [];
    let component = null;
    for (let current = node.parent; current !== undefined; current = current.parent) {
      const outer = openingOf(current);
      if (outer !== null) ancestors.push(describe(outer, checker));
      if (component === null) component = componentNameOf(current);
    }
    const self = describe(opening, checker);
    elements.push({ ...self, file, line: lineOf(source, opening), checker, ancestors, component, marker: markerOf(self) });
  });
  return elements;
}

function inKeyedList(element, usages, seen = new Set()) {
  if (listItem(element) || element.ancestors.some(listItem)) return true;
  if (element.component === null || seen.has(element.component)) return false;
  seen.add(element.component);
  return usages.of(element.component).some((usage) => inKeyedList(usage, usages, seen));
}

function animatesInline(expression, checker) {
  const style = resolve(expression, checker);
  if (style === null) return false;
  const choices = chosenValues(style);
  if (choices.length > 1) return choices.some((choice) => animatesInline(choice, checker));
  return ts.isObjectLiteralExpression(style) && style.properties.some((member) => STYLE_ANIMATION_KEYS.has(memberName(member)));
}

function judge(element, usages, selectors) {
  const findings = [];
  const isOff = (name) => isFalse(resolve(element.props.get(name), element.checker));
  if (element.kind === "motion") {
    const projection = PROJECTION_PROPS.filter((name) => element.props.has(name) && !isOff(name));
    if (projection.length > 0) findings.push({ kind: "projection", props: projection, fixedLayout: alwaysOn(element.props.get("layout") ?? null, element.checker) });
    if (element.unreadSpread) findings.push({ kind: "unread-spread" });
  }
  const entrance = element.kind === "motion" ? ENTRANCE_PROPS.filter((name) => element.props.has(name) && !(name === "initial" && isOff(name))) : [];
  const css = selectors.filter((selector) => matchesSelector(element, selector)).map(({ id }) => id);
  if (animatesInline(element.props.get("style") ?? null, element.checker)) css.push("style の animation");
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

function markedComponents(elements) {
  const markers = new Map();
  for (const { marker, file, component } of elements) {
    if (marker.kind === "named") markers.set(marker.name, new Set([...(markers.get(marker.name) ?? []), `${file} ${component ?? "部品の外"}`]));
  }
  return markers;
}

function componentUsages(elements, aliases) {
  const namesOf = (component) => {
    const names = new Set([component]);
    for (const name of names) for (const { alias } of aliases.filter((entry) => entry.component === name)) names.add(alias);
    return names;
  };
  return { of: (component) => {
    const names = namesOf(component);
    return elements.filter((element) => element.kind === "component" && names.has(element.uses));
  } };
}

export function stillOnLoadSites({ sources, stylesheets, exempt = [] }) {
  const files = sources.map(parsed);
  const elements = files.flatMap(elementsOf);
  const usages = componentUsages(elements, files.flatMap(componentAliases));
  const { selectors: animated, nested } = animatedSelectors(stylesheets);
  const exempted = new Set(exempt.map(({ file, selector }) => `${file} ${selector}`));
  const selectors = animated.filter(({ id }) => !exempted.has(id));
  const sites = elements.flatMap((element) => {
    const findings = judge(element, usages, selectors);
    return findings.length > 0 ? [{ element, findings, marker: element.marker }] : [];
  });
  const animatedIds = new Set(animated.map(({ id }) => id));
  const unusedExempt = [...exempted].filter((id) => !animatedIds.has(id));
  return { sites, markers: markedComponents(elements), unusedExempt, nested };
}

export function guardedNames(scenarios) {
  const named = new Map();
  const unnamed = [];
  for (const { file, text } of scenarios) {
    walk(parseSource(file, text), (node) => {
      if (!ts.isCallExpression(node) || calleeName(node.expression) !== GUARD) return;
      const name = stringLiteral(node.arguments[1] ?? null);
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
      problems.push(`${where(element)}: ${MARKER}="${marker.name}" を再読み込みで確かめる drive シナリオがない。support/still-on-load.mjs の ${GUARD}(page, "${marker.name}", { load, loaded }) を呼ぶ（HIRANO-787）`);
    }
  }
  for (const file of guarded.unnamed) problems.push(`${file}: ${GUARD} の2番目の引数は ${MARKER} の名前を文字列そのままで渡す`);
  for (const [name, files] of guarded.named) {
    if (!markers.has(name)) problems.push(`${files.join("、")}: ${GUARD} の "${name}" に当たる ${MARKER} の印が client にない`);
  }
  for (const [name, components] of markers) {
    if (components.size > 1) problems.push(`${MARKER}="${name}" を別の部品にも付けている（${[...components].join("、")}）。片方の画面が確かめられないまま通るので、部品ごとに名前を分け、それぞれを ${GUARD} で確かめる`);
  }
  for (const rule of nested) problems.push(`${rule}: CSS のネストは検査が読めない。平らな規則に書く`);
  for (const id of unusedExempt) problems.push(`除外の ${id} は動きのある CSS の規則に当たらない。除外から外す`);
  return problems;
}
