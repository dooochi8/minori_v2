import fc from "fast-check";

const INPUTS = 4;
const bit = fc.record({ type: fc.constant("bit"), index: fc.nat(INPUTS - 1) });

const { statement } = fc.letrec((tie) => ({
  expression: fc.oneof(
    { depthSize: "small" },
    bit,
    fc.record({ type: fc.constant("logical"), operator: fc.constantFrom("&&", "||", "??"), operands: fc.array(tie("expression"), { minLength: 2, maxLength: 3 }) }),
    fc.record({ type: fc.constant("conditional"), test: tie("expression"), whenTrue: tie("expression"), whenFalse: tie("expression") }),
    fc.record({ type: fc.constant("call"), body: tie("expression") }),
  ),
  evaluate: fc.record({ type: fc.constant("evaluate"), expression: tie("expression") }),
  statement: fc.oneof(
    { depthSize: "small" },
    tie("evaluate"),
    fc.record({ type: fc.constant("if"), test: tie("expression"), taken: tie("block"), other: fc.option(tie("block"), { nil: null }) }),
    fc.record({ type: fc.constant("loop"), times: fc.nat(2), body: tie("block") }),
    fc.record({ type: fc.constant("countdown"), times: fc.nat(2), test: tie("expression"), body: fc.array(tie("evaluate"), { maxLength: 2 }) }),
    fc.record({ type: fc.constant("switch"), subject: tie("expression"), whenTrue: tie("block"), otherwise: tie("block") }),
    fc.record({ type: fc.constant("try"), throws: tie("expression"), handler: tie("block") }),
    fc.record({ type: fc.constant("unused"), body: tie("block") }),
    fc.record({ type: fc.constant("guard"), test: tie("expression"), body: tie("block"), leave: fc.constantFrom("return;", "throw null;") }),
  ),
  block: fc.array(tie("statement"), { maxLength: 2 }),
}));

export const branchProgram = fc.record({
  body: fc.array(statement, { minLength: 1, maxLength: 3 }),
  runs: fc.array(fc.array(fc.constantFrom(true, false, null), { minLength: INPUTS, maxLength: INPUTS }), { maxLength: 2 }),
});

const DECIDES = { "&&": (value) => !value, "||": (value) => Boolean(value), "??": (value) => value !== null };

class Leave extends Error {}

function runToLeave(execute, input) {
  try {
    execute(input);
  } catch (error) {
    if (!(error instanceof Leave)) throw error;
  }
}

export function renderProgram({ body, runs }) {
  const lines = [];
  const reached = new Map();
  const at = (line, kind, arms) => {
    for (let arm = 0; arm < arms; arm += 1) reached.set(`${line}:${kind}:${arm}`, false);
    return (arm) => reached.set(`${line}:${kind}:${arm}`, true);
  };
  const write = (text) => lines.push(text);
  const next = () => lines.length + 1;

  const renderExpression = (node) => {
    if (node.type === "bit") {
      write(`input[${node.index}]`);
      return (input) => input[node.index];
    }
    if (node.type === "call") {
      const hit = at(next(), "function", 1);
      write("((again) =>");
      const evaluate = renderExpression(node.body);
      write(")(null)");
      return (input) => {
        hit(0);
        return evaluate(input);
      };
    }
    if (node.type === "conditional") {
      const hit = at(next(), "?:", 2);
      write("((");
      const evaluateTest = renderExpression(node.test);
      write(") ? (");
      const whenTrue = renderExpression(node.whenTrue);
      write(") : (");
      const whenFalse = renderExpression(node.whenFalse);
      write("))");
      return (input) => {
        const taken = Boolean(evaluateTest(input));
        hit(taken ? 0 : 1);
        return taken ? whenTrue(input) : whenFalse(input);
      };
    }
    const hit = at(next() + 1, node.operator, node.operands.length);
    write("(");
    const operands = node.operands.map((operand, index) => {
      write(index === 0 ? "[" : `${node.operator} [`);
      const evaluate = renderExpression(operand);
      write("][0]");
      return evaluate;
    });
    write(")");
    return (input) => {
      for (const [index, evaluate] of operands.entries()) {
        const value = evaluate(input);
        if (index === operands.length - 1 || DECIDES[node.operator](value)) {
          hit(index);
          return value;
        }
      }
      return undefined;
    };
  };

  const renderBlock = (statements) => {
    const executed = statements.map(renderStatement);
    return (input) => executed.forEach((execute) => execute(input));
  };

  const renderStatement = (node) => {
    const line = next();
    if (node.type === "evaluate") {
      write("void (");
      const evaluate = renderExpression(node.expression);
      write(");");
      return evaluate;
    }
    if (node.type === "if") {
      const hit = at(line, "if", 2);
      write("if (");
      const evaluate = renderExpression(node.test);
      write(") {");
      const taken = renderBlock(node.taken);
      write(node.other === null ? "}" : "} else {");
      const other = node.other === null ? () => undefined : renderBlock(node.other);
      if (node.other !== null) write("}");
      return (input) => {
        const passes = Boolean(evaluate(input));
        hit(passes ? 0 : 1);
        (passes ? taken : other)(input);
      };
    }
    if (node.type === "loop") {
      const hit = at(line, "loop", 1);
      write(`for (const turn${line} of ${JSON.stringify(Array.from({ length: node.times }, (_, turn) => turn))}) {`);
      const execute = renderBlock(node.body);
      write("}");
      return (input) => {
        for (let turn = 0; turn < node.times; turn += 1) {
          hit(0);
          execute(input);
        }
      };
    }
    if (node.type === "countdown") {
      const hit = at(line, "loop", 1);
      const hitTest = at(line + 1, "&&", 2);
      write(`for (const left${line} = ${JSON.stringify(Array.from({ length: node.times }, () => 0))};`);
      write(`left${line}.length > 0`);
      write("&& [");
      const evaluate = renderExpression(node.test);
      write("][0];");
      write(`left${line}.pop()) {`);
      const execute = renderBlock(node.body);
      write("}");
      return (input) => {
        for (let left = node.times; ; left -= 1) {
          hitTest(left > 0 ? 1 : 0);
          if (left === 0 || !evaluate(input)) return;
          hit(0);
          execute(input);
        }
      };
    }
    if (node.type === "switch") {
      write("switch (");
      const evaluate = renderExpression(node.subject);
      write(") {");
      const hitTrue = at(next(), "case", 1);
      write("case true:");
      write("void 0;");
      const whenTrue = renderBlock(node.whenTrue);
      write("break;");
      const hitDefault = at(next(), "case", 1);
      write("default:");
      write("void 0;");
      const otherwise = renderBlock(node.otherwise);
      write("}");
      return (input) => {
        const matched = evaluate(input) === true;
        (matched ? hitTrue : hitDefault)(0);
        (matched ? whenTrue : otherwise)(input);
      };
    }
    if (node.type === "try") {
      write("try {");
      write("throwIf(");
      const evaluate = renderExpression(node.throws);
      write(");");
      const hit = at(next(), "catch", 1);
      write("} catch {");
      const handle = renderBlock(node.handler);
      write("}");
      return (input) => {
        const thrown = Boolean(evaluate(input));
        hitThrowIf(0);
        hitThrows(thrown ? 0 : 1);
        if (!thrown) return;
        hit(0);
        handle(input);
      };
    }
    if (node.type === "guard") {
      const hit = at(line, "if", 2);
      write("if (");
      const evaluate = renderExpression(node.test);
      write(") {");
      const taken = renderBlock(node.body);
      write(node.leave);
      write("}");
      write("void 0;");
      return (input) => {
        const passes = Boolean(evaluate(input));
        hit(passes ? 0 : 1);
        if (!passes) return;
        taken(input);
        throw new Leave(node.leave);
      };
    }
    at(line, "function", 1);
    write(`function unused${line}() {`);
    renderBlock(node.body);
    write("}");
    return () => undefined;
  };

  const hitThrowIf = at(next(), "function", 1);
  write("function throwIf(value) {");
  const hitThrows = at(next(), "if", 2);
  write("if (value) throw value;");
  write("}");
  write("import { attempt } from \"../support.mjs\";");
  const hitMain = at(next(), "function", 1);
  write("function main(input) {");
  const execute = renderBlock(body);
  write("}");
  for (const input of runs) {
    write(`attempt(main, ${JSON.stringify(input)});`);
    hitMain(0);
    runToLeave(execute, input);
  }
  return { text: `${lines.join("\n")}\n`, reached };
}
