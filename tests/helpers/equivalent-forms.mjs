const GLOBAL_OBJECTS = Object.freeze(["globalThis", "self", "window"]);

function invoke(expression, args, consume) {
  return consume ? consume(expression) : `${expression}(${args})`;
}

export function globalFunctionForms(name, { args = "value", consume, callable = true } = {}) {
  const [global] = GLOBAL_OBJECTS;
  const forms = {
    直接: `${invoke(name, args, consume)};`,
    別名代入: `const alias = ${name}; ${invoke("alias", args, consume)};`,
    括弧の別名: `const alias = (${name}); ${invoke("alias", args, consume)};`,
    分割代入: `const { ${name} } = ${global}; ${invoke(name, args, consume)};`,
    別名の分割代入: `const { ${name}: alias } = ${global}; ${invoke("alias", args, consume)};`,
    "大域の?.": `${invoke(`${global}?.${name}`, args, consume)};`,
    '["x"]': `${invoke(`${global}["${name}"]`, args, consume)};`,
    '?.["x"]': `${invoke(`${global}?.["${name}"]`, args, consume)};`,
    "(0,x)": `${invoke(`(0, ${name})`, args, consume)};`,
    括弧: `${invoke(`(${name})`, args, consume)};`,
    "Reflect.get": `${invoke(`Reflect.get(${global}, "${name}")`, args, consume)};`,
  };
  for (const object of GLOBAL_OBJECTS) forms[`${object}.`] = `${invoke(`${object}.${name}`, args, consume)};`;
  if (callable) {
    forms["?."] = `${name}?.(${args});`;
    forms["Reflect.apply"] = `Reflect.apply(${name}, undefined, [${args}]);`;
    forms[".call"] = `${name}.call(undefined, ${args});`;
    forms[".apply"] = `${name}.apply(undefined, [${args}]);`;
    forms[".bind"] = `${name}.bind(undefined)(${args});`;
  }
  return forms;
}

export function memberForms(object, member, { args = "value", consume, callable = true, global = true } = {}) {
  const forms = {
    直接: `${invoke(`${object}.${member}`, args, consume)};`,
    別名代入: `const alias = ${object}.${member}; ${invoke("alias", args, consume)};`,
    括弧の別名: `const alias = (${object}.${member}); ${invoke("alias", args, consume)};`,
    分割代入: `const { ${member} } = ${object}; ${invoke(member, args, consume)};`,
    別名の分割代入: `const { ${member}: alias } = ${object}; ${invoke("alias", args, consume)};`,
    "?.": `${invoke(`${object}?.${member}`, args, consume)};`,
    '["x"]': `${invoke(`${object}["${member}"]`, args, consume)};`,
    '?.["x"]': `${invoke(`${object}?.["${member}"]`, args, consume)};`,
    "(0,x)": `${invoke(`(0, ${object}.${member})`, args, consume)};`,
    括弧: `${invoke(`(${object}.${member})`, args, consume)};`,
    "Reflect.get": `${invoke(`Reflect.get(${object}, "${member}")`, args, consume)};`,
  };
  if (global) forms["globalThis."] = `${invoke(`globalThis.${object}.${member}`, args, consume)};`;
  if (callable) {
    forms["Reflect.apply"] = `Reflect.apply(${object}.${member}, ${object}, [${args}]);`;
    forms[".call"] = `${object}.${member}.call(${object}, ${args});`;
    forms[".apply"] = `${object}.${member}.apply(${object}, [${args}]);`;
    forms[".bind"] = `${object}.${member}.bind(${object})(${args});`;
  }
  return forms;
}

export function moduleExportForms(module, name, { args = "", defaultExport = false } = {}) {
  const forms = {
    "名前の import": `import { ${name} } from "${module}"; ${name}(${args});`,
    "別名の import": `import { ${name} as alias } from "${module}"; alias(${args});`,
    名前空間: `import * as Module from "${module}"; Module.${name}(${args});`,
    '名前空間の["x"]': `import * as Module from "${module}"; Module["${name}"](${args});`,
    名前空間の分割代入: `import * as Module from "${module}"; const { ${name}: alias } = Module; alias(${args});`,
    別名代入: `import { ${name} } from "${module}"; const alias = ${name}; alias(${args});`,
    "(0,x)": `import { ${name} } from "${module}"; (0, ${name})(${args});`,
    ".call": `import { ${name} } from "${module}"; ${name}.call(undefined${args ? `, ${args}` : ""});`,
    "Reflect.apply": `import { ${name} } from "${module}"; Reflect.apply(${name}, undefined, [${args}]);`,
    再export: `export { ${name} as alias } from "${module}";`,
  };
  if (defaultExport) forms.default = `import Module from "${module}"; Module.${name}(${args});`;
  return forms;
}

export function memberWriteForms(object, member, value = "markup") {
  return {
    代入: `${object}.${member} = ${value};`,
    '["x"]': `${object}["${member}"] = ${value};`,
    定数のキー: `const key = "${member}"; ${object}[key] = ${value};`,
    括弧: `(${object}.${member}) = ${value};`,
    "||=": `${object}.${member} ||= ${value};`,
    "??=": `${object}.${member} ??= ${value};`,
    "+=": `${object}.${member} += ${value};`,
    分割代入の書き込み: `({ html: ${object}.${member} } = { html: ${value} });`,
    配列の分割代入の書き込み: `[${object}.${member}] = [${value}];`,
    "for-of の書き込み": `for (${object}.${member} of [${value}]) break;`,
    "Object.assign": `Object.assign(${object}, { ${member}: ${value} });`,
    "Object.assign の変数": `const values = { ${member}: ${value} }; Object.assign(${object}, values);`,
    'Object["assign"]': `Object["assign"](${object}, { ${member}: ${value} });`,
    "assign の分割代入": `const { assign } = Object; assign(${object}, { ${member}: ${value} });`,
    "Object.defineProperties": `Object.defineProperties(${object}, { ${member}: { value: ${value} } });`,
    "Reflect.defineProperty": `Reflect.defineProperty(${object}, "${member}", { value: ${value} });`,
    "Reflect.set": `Reflect.set(${object}, "${member}", ${value});`,
    "Object.defineProperty": `Object.defineProperty(${object}, "${member}", { value: ${value} });`,
  };
}

export function reflectGetForms(object, member, use) {
  return {
    "globalThis.Reflect.get": `globalThis.Reflect.get(${object}, "${member}")${use};`,
    'Reflect["get"]': `Reflect["get"](${object}, "${member}")${use};`,
    "Reflect の分割代入": `const { get } = Reflect; get(${object}, "${member}")${use};`,
    "Reflect の別名": `const read = Reflect.get; read(${object}, "${member}")${use};`,
  };
}

export function attributeForms(element, name, value) {
  return {
    'setAttribute の["x"]': `${element}["setAttribute"]("${name}", ${value});`,
    "setAttribute の定数のキー": `const key = "${name}"; ${element}.setAttribute(key, ${value});`,
    "setAttribute の.call": `${element}.setAttribute.call(${element}, "${name}", ${value});`,
    "setAttribute の.apply": `${element}.setAttribute.apply(${element}, ["${name}", ${value}]);`,
    "setAttribute の.bind": `const set = ${element}.setAttribute.bind(${element}); set("${name}", ${value});`,
    "setAttribute の名前まで.bind": `${element}.setAttribute.bind(${element}, "${name}")(${value});`,
    "setAttribute の展開": `${element}.setAttribute(...(["${name}", ${value}] as const));`,
    createAttribute: `const attribute = document.createAttribute("${name}"); attribute.value = ${value}; ${element}.setAttributeNode(attribute);`,
    createAttributeNS: `const attribute = document.createAttributeNS(null, "${name}"); attribute.value = ${value}; ${element}.setAttributeNode(attribute);`,
    "setAttribute の Reflect.apply": `Reflect.apply(${element}.setAttribute, ${element}, ["${name}", ${value}]);`,
  };
}

export function definitionForms(name) {
  return {
    function: `function ${name}(value) { return value; }`,
    "function*": `function* ${name}() {}`,
    const: `const ${name} = (value) => value;`,
    let: `let ${name} = guard;`,
    var: `var ${name} = guard;`,
    カンマ区切り: `let ready = true, ${name} = guard;`,
    "import as": `import { isPlainObject as ${name} } from "./guards.js";`,
    "export as": `export { isPlainObject as ${name} };`,
    別名の分割代入: `const { isPlainObject: ${name} } = guards;`,
    配列の分割代入: `const [${name}] = guards;`,
    メソッド: `  ${name}(value) {`,
    static: `  static ${name}(value) {`,
    クラスのフィールド: `  ${name} = (value) => value !== null;`,
    "オブジェクトのプロパティ": `const guards = { ${name}: (value) => value !== null };`,
    "オブジェクトのメソッド": `const guards = { ${name}(value) { return value !== null; } };`,
    大域への代入: `globalThis.${name} = guard;`,
  };
}

export function presenceForms(object, member) {
  const access = `${object}.${member}`;
  return {
    "=== null": `const absent = ${access} === null;`,
    "== null": `const absent = ${access} == null;`,
    "!== null": `if (${access} !== null) return;`,
    逆向き: `if (null === ${access}) return;`,
    "=== undefined": `const absent = ${access} === undefined;`,
    否定: `if (!${access}) return;`,
    二重否定: `const present = !!${access};`,
    Boolean: `const present = Boolean(${access});`,
    真偽値: `if (${access}) return;`,
    三項: `const input = ${access} ? await read() : undefined;`,
    "??": `const stream = ${access} ?? empty;`,
    '["x"]': `if (${object}["${member}"] === null) return;`,
    "?.": `if (${object}?.${member} === null) return;`,
    括弧: `if ((${access}) === null) return;`,
    分割代入: `const { ${member} } = ${object}; if (${member} === null) return;`,
    別名代入: `const value = ${access}; if (value === null) return;`,
    別名代入の否定: `const value = ${access}; if (!value) return;`,
  };
}

export const SKIP_OPTION_FORMS = Object.freeze({
  "{ skip: true }": `test("保存する", { skip: true }, () => {});`,
  "名前が変数の { skip: true }": `test(name, { skip: true }, () => {});`,
  "名前が式の { only: true }": `it(labels.save, { only: true }, () => {});`,
  "{ todo }": `test("保存する", { todo }, () => {});`,
  "{ only: true } を後ろに": `test("保存する", { timeout: 1000, only: true }, () => {});`,
  "名前つき import": `import { test, skip } from "node:test";`,
  "名前つき import の別名": `import { only as focus } from "node:test";`,
});
