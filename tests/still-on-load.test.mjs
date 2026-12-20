import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { repositoryRoot, scenariosDirectory } from "../scripts/verify-app.mjs";
import { stillOnLoadProblems, stillOnLoadSites } from "./helpers/still-on-load-sites.mjs";

const CLIENT = "apps/client/app";
const EXEMPT = [
  {
    file: `${CLIENT}/usage/styles.css`,
    selector: ".usage-ring__value",
    reason: "利用枠のカードは並べ替えがなく、輪が回り込む入りは表示のたび（ボタンで取り直したときを含む）の演出。並びは API の順のまま変わらない",
  },
  {
    file: `${CLIENT}/compose-screen.css`,
    selector: ".compose-layout__result .text-result__section",
    reason: "生成した結果の項目は決まった順で、並べ替えがない。入りは新しい結果を出したときの演出",
  },
];

async function filesUnder(directory, extension) {
  const entries = await readdir(path.join(repositoryRoot, directory), { recursive: true });
  const files = entries.filter((file) => file.endsWith(extension)).map((file) => `${directory}/${file}`).sort();
  return Promise.all(files.map(async (file) => ({ file, text: await readFile(path.join(repositoryRoot, file), "utf8") })));
}

const repository = {
  sources: await filesUnder(CLIENT, ".tsx"),
  stylesheets: await filesUnder(CLIENT, ".css"),
  scenarios: (await filesUnder(scenariosDirectory, ".mjs")).filter(({ file }) => !file.startsWith(`${scenariosDirectory}/support/`)),
  exempt: EXEMPT,
};

function replaced(entries, file, from, to) {
  const target = entries.find((entry) => entry.file === file);
  assert.ok(target?.text.includes(from), `${file} に ${from} がない`);
  return entries.map((entry) => (entry === target ? { file, text: entry.text.replace(from, to) } : entry));
}

const css = (text) => [{ file: "app/styles.css", text }];
const tsx = (text) => [{ file: "app/list.tsx", text }];
const scenario = (text) => [{ file: "scenarios/list.mjs", text }];
const check = ({ sources, stylesheets = css(""), scenarios = scenario(""), exempt = [] }) => stillOnLoadProblems({ sources, stylesheets, scenarios, exempt });

test("除外には理由がある", () => {
  for (const entry of EXEMPT) assert.ok(entry.reason.length > 0, `${entry.file} ${entry.selector}`);
});

test("今の main の並べ替えの動きと key 付きの行の動きは、すべて drive で再読み込みの確認を受けている", () => {
  assert.deepEqual(stillOnLoadProblems(repository), []);
  const { sites } = stillOnLoadSites(repository);
  const names = new Set(sites.map(({ marker }) => marker.name));
  for (const name of ["home-apps", "arriving-row", "invitation-row"]) assert.ok(names.has(name), `${name} を見つけられない: ${[...names].join(",")}`);
});

test("ホームのカードの layout を条件なしにすると落ちる（HIRANO-711 の再現）", () => {
  const sources = replaced(repository.sources, `${CLIENT}/routes/home.tsx`, 'layout={slideOnReorder ? "position" : false}', 'layout="position"');
  const problems = stillOnLoadProblems({ ...repository, sources });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /routes\/home\.tsx:\d+ <motion\.div>: layout を条件なしで付けている/u);
});

test("ホームの再読み込みの確認をシナリオから外すと落ちる", () => {
  const scenarios = replaced(repository.scenarios, `${scenariosDirectory}/home-bento.mjs`, 'assertStillOnLoad(page, "home-apps"', 'settleMotion(page, "home-apps"');
  const problems = stillOnLoadProblems({ ...repository, scenarios });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /routes\/home\.tsx:\d+ <motion\.div>: data-still-on-load="home-apps" を再読み込みで確かめる drive シナリオがない/u);
});

test("招待の行の印を外すと落ちる（key 付きの行の CSS animation）", () => {
  const sources = replaced(repository.sources, `${CLIENT}/routes/members.tsx`, ' data-still-on-load="invitation-row"', "");
  const problems = stillOnLoadProblems({ ...repository, sources });
  assert.equal(problems.length, 2);
  assert.match(problems[0], /routes\/members\.tsx:\d+ <li>: key 付きの行の CSS animation（.*\.management-row\[data-arrived\]/u);
  assert.match(problems[1], /management-hidamari\.mjs: assertStillOnLoad の "invitation-row" に当たる data-still-on-load の印が client にない/u);
});

test("layout を条件なしで付け、印もない部品は落ちる", () => {
  const problems = check({ sources: tsx('export function Grid({ apps }) { return apps.map((app) => <motion.div key={app.id} layout>{app.name}</motion.div>); }') });
  assert.equal(problems.length, 2);
  assert.match(problems[0], /app\/list\.tsx:1 <motion\.div>: layout を条件なしで付けている/u);
  assert.match(problems[1], /motion の layout があるのに data-still-on-load="<名前>" の印/u);
  for (const value of ['layout="position"', "layout={true}", 'layout={"size"}']) {
    const fixed = check({ sources: tsx(`export function Grid() { return <motion.div layout${value.slice(6)} data-still-on-load="grid" />; }`), scenarios: scenario('await assertStillOnLoad(page, "grid", {});') });
    assert.equal(fixed.length, 1, value);
  }
});

test("印があっても、再読み込みを確かめるシナリオがなければ落ちる", () => {
  const sources = tsx('export function Grid({ ready }) { return <motion.div layout={ready ? "position" : false} data-still-on-load="grid" />; }');
  assert.deepEqual(check({ sources }), ['app/list.tsx:1 <motion.div>: data-still-on-load="grid" を再読み込みで確かめる drive シナリオがない。support/motion.mjs の assertStillOnLoad(page, "grid", { load, loaded }) を呼ぶ（HIRANO-787）']);
  assert.deepEqual(check({ sources, scenarios: scenario('await assertStillOnLoad(page, "grid", { load: () => page.reload(), loaded: () => ready() });') }), []);
});

test("印は文字列そのままで、シナリオの名前も文字列そのままで渡す", () => {
  const sources = tsx("export function Grid({ name, ready }) { return <motion.span layoutId=\"pill\" data-still-on-load={name} />; }");
  assert.match(check({ sources })[0], /印（文字列そのまま）がない/u);
  const named = tsx('export function Grid() { return <motion.span layoutId="pill" data-still-on-load="pill" />; }');
  assert.deepEqual(check({ sources: named, scenarios: scenario('const name = "pill"; await assertStillOnLoad(page, name, {}); await assertStillOnLoad(page, "pill", {});') }), [
    "scenarios/list.mjs: assertStillOnLoad の2番目の引数は data-still-on-load の名前を文字列そのままで渡す",
  ]);
  assert.deepEqual(check({ sources: named, scenarios: scenario('await assertStillOnLoad(page, "pill", {}); await assertStillOnLoad(page, "gone", {});') }), [
    'scenarios/list.mjs: assertStillOnLoad の "gone" に当たる data-still-on-load の印が client にない',
  ]);
});

test("key 付きの行に CSS の入りを付けると落ちる（#408 の再現）", () => {
  const stylesheets = css(".history-row { animation: motion-rise 200ms ease-out backwards; }");
  const problems = check({ sources: tsx('export function History({ items }) { return <ul>{items.map((item) => <li key={item.id} className="history-row">{item.title}</li>)}</ul>; }'), stylesheets });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /app\/list\.tsx:1 <li>: key 付きの行の CSS animation（app\/styles\.css \.history-row）/u);
  assert.deepEqual(check({ sources: tsx('export function History({ items }) { return <ul className="history">{items.map((item) => <li key={item.id}>{item.title}</li>)}</ul>; }'), stylesheets: css(".history { animation: motion-rise 200ms; }") }), []);
});

test("行を部品に分けて key を呼び出し側で付けても、行の中の動きを見つける", () => {
  const sources = [
    { file: "app/row.tsx", text: 'export function Row({ item }) { return <li className="row"><span className="row__mark">{item.title}</span></li>; }' },
    { file: "app/list.tsx", text: "export function List({ items }) { return <ul>{items.map((item) => (item.hidden ? null : <Row key={item.id} item={item} />))}</ul>; }" },
  ];
  const problems = check({ sources, stylesheets: css(".row .row__mark { animation-name: motion-glow; }") });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /app\/row\.tsx:1 <span>: key 付きの行の CSS animation/u);
});

test("key 付きの行の motion の入りは、展開した props でも見つける", () => {
  const sources = tsx([
    "const ENTER = { initial: { opacity: 0 }, animate: { opacity: 1 } } as const;",
    "function Item({ children }) { return <motion.li {...ENTER}>{children}</motion.li>; }",
    "export function List({ items }) { return <ul>{items.map((item) => <Item key={item.id}>{item.title}</Item>)}</ul>; }",
  ].join("\n"));
  assert.match(check({ sources })[0], /app\/list\.tsx:2 <motion\.li>: key 付きの行の motion の initial・animate/u);
  const unknown = tsx("function Item({ motionProps }) { return <motion.li {...motionProps} />; }\nexport function List({ items }) { return items.map((item) => <Item key={item.id} />); }");
  assert.match(check({ sources: unknown })[0], /key 付きの行の motion の 展開した props/u);
  const still = tsx("export function List({ items }) { return items.map((item) => <motion.li key={item.id} initial={false} />); }");
  assert.deepEqual(check({ sources: still }), []);
});

test("作り直しのための key、終わりのない動き、付いていない属性の条件は対象にしない", () => {
  const stylesheets = css([
    ".screen { animation: motion-rise 200ms; }",
    ".chip::before { animation: motion-breathe 1s infinite; }",
    ".skeleton::after { animation-name: motion-shimmer; }",
    ".skeleton::after { animation-iteration-count: infinite; }",
    ".row[data-arrived] { animation: motion-rise 200ms; }",
  ].join("\n"));
  const sources = tsx([
    "export function Page({ id, items }) {",
    "  return <Screen key={id}><div className=\"screen\" />{items.map((item) => <li key={item.id} className=\"row\"><span className=\"chip\" /><span className=\"skeleton\" /></li>)}</Screen>;",
    "}",
  ].join("\n"));
  assert.deepEqual(check({ sources, stylesheets }), []);
  const arrived = tsx("export function Page({ items }) { return items.map((item) => <li key={item.id} className=\"row\" data-arrived={item.fresh ? \"\" : undefined} />); }");
  assert.match(check({ sources: arrived, stylesheets })[0], /<li>: key 付きの行の CSS animation（app\/styles\.css \.row\[data-arrived\]）/u);
});

test("除外した CSS の規則は対象にせず、当たらない除外は落とす", () => {
  const stylesheets = css(".ring { animation: motion-turn-in 300ms; }");
  const sources = tsx('export function Cards({ rows }) { return rows.map((row) => <li key={row.id}><svg><circle className="ring" /></svg></li>); }');
  assert.equal(check({ sources, stylesheets }).length, 1);
  assert.deepEqual(check({ sources, stylesheets, exempt: [{ file: "app/styles.css", selector: ".ring", reason: "x" }] }), []);
  assert.deepEqual(check({ sources, stylesheets, exempt: [{ file: "app/styles.css", selector: ".ring", reason: "x" }, { file: "app/styles.css", selector: ".gone", reason: "x" }] }), [
    "除外の app/styles.css .gone は動きのある CSS の規則に当たらない。除外から外す",
  ]);
});
