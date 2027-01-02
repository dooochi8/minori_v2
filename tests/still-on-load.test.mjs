import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { repositoryFiles } from "../scripts/repository-files.mjs";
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
  {
    file: `${CLIENT}/login-friends/styles.css`,
    selector: ".login-friend__figure",
    reason: "ログイン画面の5体は決まった順で並び、並べ替えもデータの読み込みもない。登場は画面を開くたびの演出（HIRANO-983）",
  },
  {
    file: `${CLIENT}/login-friends/styles.css`,
    selector: '.login-friends[data-mood="delighted"] .login-friend__figure',
    reason: "サインインが通ったときだけの喜ぶ演出で、画面を開いたときには動かない（HIRANO-983）",
  },
  {
    file: `${CLIENT}/compose-screen.css`,
    selector: ".compose-layout__result .text-draft-editor > :where(h2, p:not([role]), fieldset, .text-draft-editor__field, .text-draft-editor__actions)",
    reason: "下書きの欄は AI App ごとに決まった順（TEXT_FIELDS）で、並べ替えがない。入りは新しい結果を出したときの演出",
  },
];

async function filesUnder(directory, extension) {
  const files = repositoryFiles(repositoryRoot, [`${directory}/*${extension}`]);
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
const MOTION_IMPORT = 'import { motion } from "motion/react";\n';
const tsx = (text) => [{ file: "app/list.tsx", text: `${MOTION_IMPORT}${text}` }];
const scenario = (text) => [{ file: "scenarios/list.mjs", text }];
const check = ({ sources, stylesheets = css(""), scenarios = scenario(""), exempt = [] }) => stillOnLoadProblems({ sources, stylesheets, scenarios, exempt });

test("除外には理由がある", () => {
  for (const entry of EXEMPT) assert.ok(entry.reason.length > 0, `${entry.file} ${entry.selector}`);
});

test("今のコードの並べ替えの動きと key 付きの行の動きは、すべて drive で再読み込みの確認を受けている", () => {
  assert.deepEqual(stillOnLoadProblems(repository), []);
  const { sites } = stillOnLoadSites(repository);
  const names = new Set(sites.map(({ marker }) => marker.name));
  for (const name of ["home-apps", "feature-carousel-selected", "nav-pill", "arriving-row", "invitation-row"]) assert.ok(names.has(name), `${name} を見つけられない: ${[...names].join(",")}`);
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
  assert.match(problems[0], /app\/list\.tsx:2 <motion\.div>: layout を条件なしで付けている/u);
  assert.match(problems[1], /motion の layout があるのに data-still-on-load="<名前>" の印/u);
  const fixedForms = [
    'layout="position"',
    "layout={true}",
    'layout={"size"}',
    "layout={LAYOUT}",
    'layout={ready ? "position" : "size"}',
    "{...{ layout: true }}",
    "{...FIXED}",
    "layout={false} {...{ layout: true }}",
    "layout={ready || true}",
    'layout={"position" && LAYOUT}',
    "layout={!false}",
  ];
  const reassigned = check({
    sources: tsx('let layout = "position";\nexport function Grid({ ready }) { layout = ready ? "position" : false; return <motion.div layout={layout} data-still-on-load="grid" />; }'),
    scenarios: scenario('await assertStillOnLoad(page, "grid", {});'),
  });
  assert.deepEqual(reassigned, [], "let は書き換えられるので固定の値として読まない");
  const conditional = check({ sources: tsx('export const Grid = ({ ready }) => <motion.div layout={ready && "position"} data-still-on-load="grid" />;'), scenarios: scenario('await assertStillOnLoad(page, "grid", {});') });
  assert.deepEqual(conditional, [], "条件つきの layout を条件なしと数えた");
  const row = check({ sources: tsx('export const L = ({ items }) => items.map((item) => <motion.li key={item.id} layout initial={{ opacity: 0 }} />);') });
  assert.match(row[0], /layout を条件なしで付けている/u);
  const reorder = check({ sources: [{ file: "app/list.tsx", text: 'import { Reorder } from "motion/react";\nexport const L = () => <Reorder.Item />;' }] });
  assert.match(reorder[0], /<Reorder\.Item>: layout を条件なしで付けている/u);
  for (const form of fixedForms) {
    const fixed = check({
      sources: tsx(`import { motion } from "motion/react";\nconst LAYOUT = "position";\nconst FIXED = { layout: "position" };\nexport function Grid({ ready }) { return <motion.div ${form} data-still-on-load="grid" />; }`),
      scenarios: scenario('await assertStillOnLoad(page, "grid", {});'),
    });
    assert.equal(fixed.length, 1, form);
    assert.match(fixed[0], /layout を条件なしで付けている/u, form);
  }
});

test("印があっても、再読み込みを確かめるシナリオがなければ落ちる", () => {
  const sources = tsx('export function Grid({ ready }) { return <motion.div layout={ready ? "position" : false} data-still-on-load="grid" />; }');
  assert.deepEqual(check({ sources }), ['app/list.tsx:2 <motion.div>: data-still-on-load="grid" を再読み込みで確かめる drive シナリオがない。support/still-on-load.mjs の assertStillOnLoad(page, "grid", { load, loaded }) を呼ぶ（HIRANO-787）']);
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
  assert.match(problems[0], /app\/list\.tsx:2 <li>: key 付きの行の CSS animation（app\/styles\.css \.history-row）/u);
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
  assert.match(check({ sources })[0], /app\/list\.tsx:3 <motion\.li>: key 付きの行の motion の initial・animate/u);
  const unknown = tsx("function Item({ motionProps }) { return <motion.li {...motionProps} />; }\nexport function List({ items }) { return items.map((item) => <Item key={item.id} />); }");
  assert.match(check({ sources: unknown })[0], /<motion\.li>: motion に中身を読めない展開した props（layout や入りを隠せる）/u);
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

test("画面のつなぎの疑似要素（::view-transition-*）は文書の上に描かれ、行の要素には当たらない", () => {
  const sources = tsx('export function Page({ items }) { return items.map((item) => <li key={item.id} className="row" />); }');
  assert.deepEqual(check({ sources, stylesheets: css("::view-transition-new(root) { animation: motion-screen-enter 200ms; }\n:root::view-transition-old(*) { animation: motion-screen-leave 200ms; }") }), []);
  assert.equal(check({ sources, stylesheets: css(".row::before { animation: motion-rise 200ms; }") }).length, 1, "要素に付く ::before まで外した");
});

test("除外した CSS の規則は対象にせず、当たらない除外は落とす", () => {
  const stylesheets = css(".ring { animation: motion-turn-in 300ms; }");
  const sources = tsx('export function Cards({ rows }) { return rows.map((row) => <li key={row.id}><svg><circle className="ring" /></svg></li>); }');
  assert.equal(check({ sources, stylesheets }).length, 1);
  assert.deepEqual(check({ sources, stylesheets, exempt: [{ file: "app/styles.css", selector: ".ring", reason: "x" }] }), []);
  assert.deepEqual(check({ sources, stylesheets, exempt: [{ file: "app/styles.css", selector: ".ring", reason: "x" }, { file: "app/styles.css", selector: ".gone", reason: "x" }] }), [
    "除外の app/styles.css .gone は動きのある CSS の規則に当たらない。除外から外す",
  ]);
  assert.equal(check({ sources: tsx("export const A = () => null;"), stylesheets: css(".row:hover { animation: motion-lift 150ms; }"), exempt: [{ file: "app/styles.css", selector: ".row:hover", reason: "x" }] }).length, 1);
});

const motionSites = (text) => stillOnLoadSites({ sources: [{ file: "app/list.tsx", text }], stylesheets: [] }).sites.map(({ element, findings }) => `${element.name}:${findings.map(({ kind }) => kind).join("+")}`);

test("motion の別名・m・motion.create・motion() で作った部品の layout も見つける", () => {
  const cases = [
    ['import { motion as M } from "motion/react";\nexport const A = () => <M.div layout={x ? "position" : false} />;', ["M.div:projection"]],
    ['import { m } from "motion/react";\nexport const A = () => <m.div layoutId="pill" />;', ["m.div:projection"]],
    ['import * as Motion from "motion/react";\nexport const A = () => <Motion.motion.div layout={x && "position"} />;', ["Motion.motion.div:projection"]],
    ['import { motion } from "motion/react";\nconst Card = motion.create("div");\nexport const A = () => <Card layoutId="card" />;', ["Card:projection"]],
    ['import { motion } from "framer-motion";\nconst Card = motion(Base);\nexport const A = () => <Card layout={x ? "position" : false} />;', ["Card:projection"]],
    ['import { motion } from "motion/react";\nconst P = { layoutId: "pill" };\nexport const A = ({ q }) => <><motion.div {...P} /><motion.div {...{ layout: q && "position" }} /><motion.div {...q} /></>;', ["motion.div:projection", "motion.div:projection", "motion.div:unread-spread"]],
    ['import * as m from "motion/react-m";\nexport const A = () => <m.div layoutId="pill" />;', ["m.div:projection"]],
    ['import * as motion from "motion/react-client";\nexport const A = () => <motion.div layoutId="pill" />;', ["motion.div:projection"]],
    ['import { MotionDiv } from "motion/react-client";\nexport const A = () => <MotionDiv layoutId="pill" />;', ["MotionDiv:projection"]],
    ['import { motion } from "motion/react";\nconst Card = motion.div;\nconst { li: Item } = motion;\nexport const A = () => <><Card layoutId="a" /><Item layoutId="b" /></>;', ["Card:projection", "Item:projection"]],
    ['import { Reorder } from "motion/react";\nexport const A = () => <Reorder.Group><Reorder.Item /><Reorder.Item layout={false} /></Reorder.Group>;', ["Reorder.Item:projection"]],
    ['import { motion } from "motion/react";\nexport const A = ({ still }) => { const Tag = still ? "li" : motion.li; return <Tag layoutId="x" />; };', ["Tag:projection"]],
    ['import { motion } from "motion/react";\nexport const A = ({ Base }) => { const Tag = Base ?? motion.li; return <Tag layoutId="x" />; };', ["Tag:projection"]],
    ['import { motion } from "motion/react";\nexport const A = ({ as }) => { const Tag = motion[as]; return <Tag layoutId="x" />; };', ["Tag:projection"]],
    ['import { Reorder } from "motion/react";\nexport const A = () => <Reorder.Board layout />;', []],
    ['import { motion } from "motion/react";\nconst Card = Other;\nconst Other = Card;\nexport const A = () => <Card layout />;', []],
    ['import { motion } from "motion/react";\nexport const A = ({ items }) => items.map((item) => <motion.li key={item} initial={{ opacity: 0 }} />);', ["motion.li:entrance"]],
    ['import { motion } from "motion/react";\nexport const A = ({ q }) => <motion.div {...{ ...q }} />;', ["motion.div:unread-spread"]],
    ['import { motion } from "motion/react";\nexport const A = ({ q }) => <><motion.div {...{ [q]: true }} /><motion.div {...{ onTap() {} }} /></>;', ["motion.div:unread-spread", "motion.div:unread-spread"]],
    ['import { motion } from "motion/react";\nexport const A = () => <motion.div {...{ layout: true }} layout={false} />;', []],
    ['import { motion } from "motion/react";\nconst a = b;\nconst b = a;\nexport const A = () => <motion.div layout={a} />;', ["motion.div:projection"]],
    ['import { motion } from "motion/react";\nexport const A = () => <><motion.div layout={false} /><motion.div /><other.div layout /></>;', []],
    ['const motion = { div: "div" };\nexport const A = () => <motion.div layout />;', []],
  ];
  for (const [text, expected] of cases) assert.deepEqual(motionSites(text), expected, text);
});

test("key 付きの行は map・flatMap・Array.from・別の関数・変数・push・配列・spread の key のどれで作っても見つけ、作り直しの key は除く", () => {
  const row = 'className="row"';
  const keyed = [
    `export const L = ({ items }) => <ul>{items.map((item) => <li key={item.id} ${row} />)}</ul>;`,
    `export const L = ({ items }) => <ul>{items.flatMap((item) => [<li key={item.id} ${row} />])}</ul>;`,
    `export const L = ({ items }) => <ul>{Array.from(items, (item) => <li key={item.id} ${row} />)}</ul>;`,
    `function renderRow(item) { return <li key={item.id} ${row} />; }\nexport const L = ({ items }) => <ul>{items.map(renderRow)}</ul>;`,
    `export const L = ({ items }) => <ul>{items.map((item) => { const element = <li key={item.id} ${row} />; return element; })}</ul>;`,
    `export function L({ items }) { const out = []; for (const item of items) out.push(<li key={item.id} ${row} />); return <ul>{out}</ul>; }`,
    `export const L = () => <ul>{[<li key="a" ${row} />, <li key="b" ${row} />]}</ul>;`,
    `export const L = ({ items }) => <ul>{items.map((item) => <li {...{ key: item.id }} ${row} />)}</ul>;`,
    `export const L = ({ items }) => <ul>{items.map((item) => item.hidden ? null : (<li key={item.id} ${row} />))}</ul>;`,
  ];
  keyed.push(`export const Rows = items.map((item) => <li key={item.id} ${row} />);`);
  const stylesheets = css(".row { animation: motion-rise 200ms; }");
  for (const text of keyed) assert.ok(check({ sources: [{ file: "app/list.tsx", text }], stylesheets }).length > 0, text);
  const remount = [
    `export function Page({ id }) { return <li key={id} ${row} />; }`,
    `export const Page = ({ id }) => <div><li key={id} ${row} /></div>;`,
    `export function Page({ id, ready }) { if (ready) return <li key={id} ${row} />; return null; }`,
    `export const Page = ({ id, ready }) => <div>{ready ? <li key={id} ${row} /> : null}</div>;`,
    `export const Page = ({ id }) => <Frame icon={<li key={id} ${row} />} />;`,
    `export const Page = ({ id, ready }) => ready && <li key={id} ${row} />;`,
    `export function Page({ id, kind }) { switch (kind) { case "a": return <li key={id} ${row} />; default: { return <li key={id} ${row} />; } } }`,
    `export function Page({ id }) { try { return <li key={id} ${row} />; } catch { return <li key={id} ${row} />; } }`,
    `export const Page = memo(({ id }) => <li key={id} ${row} />);`,
    `export const Page = ({ id }) => (<li key={id} ${row} /> as ReactNode);`,
    `export const Page = ({ id }) => <li key={id} ${row} /> satisfies ReactNode;`,
    `export const Page = ({ id }) => (<li key={id} ${row} />)!;`,
    `export default function ({ id }) { return <li key={id} ${row} />; }`,
    `export default memo(({ id }) => <li key={id} ${row} />);`,
    `export const Page = ({ id }) => { const head = <div><li key={id} ${row} /></div>; return head; };`,
  ];
  for (const text of remount) assert.deepEqual(check({ sources: [{ file: "app/list.tsx", text }], stylesheets }), [], text);
});

test("key 付きの行の motion は whileInView・variants の入りも見つける", () => {
  for (const prop of ["whileInView={{ opacity: 1 }}", "variants={ROW}", 'animate="show"', "initial={{ opacity: 0 }}"]) {
    const [problem] = check({ sources: tsx(`export const L = ({ items }) => items.map((item) => <motion.li key={item.id} ${prop} />);`) });
    assert.match(problem ?? "", /key 付きの行の motion の/u, prop);
  }
});

test("CSS の :is()・:where()・子の結合子・属性・タグ・インラインの style を読み分ける", () => {
  const list = (attributes, tag = "li") => tsx(`export const L = ({ items }) => <ul className="list">{items.map((item) => <${tag} key={item.id} ${attributes} />)}</ul>;`);
  const flagged = [
    [":is(.row) { animation: motion-rise 200ms; }", list('className="row"')],
    [":where(.list) :is(.row, .other) { animation: motion-rise 200ms; }", list('className="row"')],
    [".list > [data-arrived] { animation: motion-rise 200ms; }", list("data-arrived")],
    [".list > * { animation: motion-rise 200ms; }", list("")],
    ["li.row { animation: motion-rise 200ms; }", list('className="row"')],
    [".row { animation: motion-rise 200ms; }", list("className={`row ${item.tone}`}")],
    [".row { animation: motion-rise 200ms; }", tsx('const ROW = "row";\nexport const L = ({ items }) => items.map((item) => <li key={item.id} className={ROW} />);')],
    [".row { animation: motion-rise 200ms; }", list("className={cx({ row: item.fresh })}")],
    [".row { animation: motion-rise 200ms, motion-breathe 1s infinite; }", list('className="row"')],
    [".row { animation: motion-rise 200ms; } @media (width > 1px) { .row { animation-iteration-count: infinite; } }", list('className="row"')],
    [".row:not(:hover) { animation: motion-rise 200ms; }", list('className="row"')],
    [":is(.row, .row:hover) { animation: motion-rise 200ms; }", list('className="row"')],
    [":is(:where(.row)) { animation: motion-rise 200ms; }", list('className="row"')],
    [".row:not(.gone, [hidden]) { animation: motion-rise 200ms; }", list('className="row"')],
    ['.row[data-tone="a.b"] { animation: motion-rise 200ms; }', list('className="row" data-tone="a"')],
    [".row + .row { animation: motion-rise 200ms; }", list('className="row"')],
    [".list >\n  .row { animation: motion-rise 200ms; }", list('className="row"')],
    ["@scope (.list) { > .row { animation: motion-rise 200ms; } }", list('className="row"')],
    [".row:is(li, div) { animation: motion-rise 200ms; }", list('className="row"')],
    ["li:is(.list > .row) { animation: motion-rise 200ms; }", list('className="row"')],
    [".list > li:not(.gone):where(.row) { animation: motion-rise 200ms; }", list('className="row"')],
    [".row:not(:is(.gone, [hidden])) { animation: motion-rise 200ms; }", list('className="row"')],
    ['[title="a b"]:is(.row) { animation: motion-rise 200ms; }', list('className="row" title="a b"')],
    ["", list("style={item.fresh ? { animation: \"motion-rise 200ms\" } : undefined}")],
    ["", list("style={item.fresh && { animation: \"motion-rise 200ms\" }}")],
    [".row + [data-arrived] { animation: motion-rise 200ms; }", list("data-arrived")],
    [".row ~ [data-arrived] { animation: motion-rise 200ms; }", list("data-arrived")],
    [".list [data-arrived] { animation: motion-rise 200ms; }", list("data-arrived")],
    [".row { animation: none; animation: motion-rise 200ms; }", list('className="row"')],
    [".row { animation-iteration-count: infinite; } .row { animation-iteration-count: 1; } @media print { .row { animation-name: motion-rise; } }", list('className="row"')],
    ["", list("style={{ animation: \"motion-rise 200ms\", color: \"red\" }}")],
    ["", list("style={{ animationName: \"motion-rise\" }}")],
  ];
  for (const [text, sources] of flagged) assert.equal(check({ sources, stylesheets: css(text) }).length, 1, `${text} ${sources[0].text}`);
  const quiet = [
    [".other > * { animation: motion-rise 200ms; }", list("")],
    [":is(.row) { animation: motion-rise 200ms; }", list('className="other"')],
    [".row > .mark { animation: motion-rise 200ms; }", tsx('export const L = ({ items }) => items.map((item) => <li key={item.id} className="row"><div><span className="mark" /></div></li>);')],
    [".row >\n .mark { animation: motion-rise 200ms; }", tsx('export const L = ({ items }) => items.map((item) => <li key={item.id} className="row"><div><span className="mark" /></div></li>);')],
    [".row { animation: motion-breathe 1s infinite; } @media print { .row { animation-name: motion-shimmer; } }", list('className="row"')],
    [":is(.row:hover, .row:active) { animation: motion-lift 150ms; }", list('className="row"')],
    ["div.row { animation: motion-rise 200ms; }", list('className="row"', "motion.li")],
    [".row:is(div, span) { animation: motion-rise 200ms; }", list('className="row"')],
    ["div:is(.row) { animation: motion-rise 200ms; }", list('className="row"')],
    ["li:is(.other > .row) { animation: motion-rise 200ms; }", list('className="row"')],
    ["", list("style={item.fresh ? { color: \"red\" } : undefined}")],
    ["div.row { animation: motion-rise 200ms; }", list('className="row"')],
    [".list > [data-arrived] { animation: motion-rise 200ms; }", list('className="row"')],
    [".list > .list > [data-arrived] { animation: motion-rise 200ms; }", list("data-arrived")],
    [".list .list [data-arrived] { animation: motion-rise 200ms; }", list("data-arrived")],
    [".outer .list [data-arrived] { animation: motion-rise 200ms; }", list("data-arrived")],
    [".row { animation: none; }", list('className="row"')],
    [".row:hover { animation: motion-lift 150ms; }", list('className="row"')],
    [".row:focus-visible { animation: motion-lift 150ms; }", list('className="row"')],
    ["@keyframes motion-rise { from { opacity: 0; } .row { animation: x 1s; } }", list('className="row"')],
    ["", list("style={{ color: \"red\" }}")],
  ];
  for (const [text, sources] of quiet) assert.deepEqual(check({ sources, stylesheets: css(text) }), [], `${text} ${sources[0].text}`);
});

test("部品の外にある祖先は呼び出し側にあるとみなすのは、対象を名前で絞った規則だけ", () => {
  const sources = [
    { file: "app/row.tsx", text: 'export function Row() { return <li className="row" />; }' },
    { file: "app/list.tsx", text: "export const L = ({ items }) => items.map((item) => <Row key={item.id} />);" },
  ];
  assert.equal(check({ sources, stylesheets: css(".screen .row { animation: motion-rise 200ms; }") }).length, 1);
  assert.equal(check({ sources, stylesheets: css(".screen > .row { animation: motion-rise 200ms; }") }).length, 1);
  assert.deepEqual(check({ sources, stylesheets: css(".screen > * { animation: motion-rise 200ms; }") }), []);
});

test("行の部品は memo・forwardRef で包んでも、別名で import しても、互いを呼び合っても見つける", () => {
  const stylesheets = css(".row { animation: motion-rise 200ms; }");
  const list = "export const L = ({ items }) => items.map((item) => <Row key={item.id} />);";
  const wrapped = ["memo(() => <li className=\"row\" />)", "memo(function Inner() { return <li className=\"row\" />; })", "React.forwardRef((props, ref) => <li ref={ref} className=\"row\" />)", "memo(forwardRef(() => <li className=\"row\" />))"];
  for (const row of wrapped) assert.equal(check({ sources: [{ file: "app/list.tsx", text: `const Row = ${row};\n${list}` }], stylesheets }).length, 1, row);
  const renamed = [
    { file: "app/row.tsx", text: 'export function Row() { return <li className="row" />; }' },
    { file: "app/list.tsx", text: 'import { Row as Line } from "./row";\nexport const L = ({ items }) => items.map((item) => <Line key={item.id} />);' },
  ];
  assert.equal(check({ sources: renamed, stylesheets }).length, 1);
  for (const line of ["memo(Inner)", "React.memo(forwardRef(Inner))", "Inner"]) {
    const separate = [{ file: "app/row.tsx", text: `function Inner() { return <li className="row" />; }\nexport const Row = ${line};` }, { file: "app/list.tsx", text: list }];
    assert.equal(check({ sources: separate, stylesheets }).length, 1, line);
  }
  const looped = [{ file: "app/row.tsx", text: `const Row = Inner;\nconst Inner = Row;\nexport const Other = () => <li className="row" />;\n${list}` }];
  assert.deepEqual(check({ sources: looped, stylesheets }), []);
  const namespaced = [renamed[0], { file: "app/list.tsx", text: 'import * as rows from "./row";\nexport const L = ({ items }) => items.map((item) => <rows.Row key={item.id} />);' }];
  assert.equal(check({ sources: namespaced, stylesheets }).length, 1);
  const cyclic = [{ file: "app/tree.tsx", text: 'export function Tree() { return <div className="row"><Branch /></div>; }\nfunction Branch() { return <Tree />; }' }];
  assert.deepEqual(check({ sources: cyclic, stylesheets }), []);
});

test("同じ名前の変数が別の部品にあっても、その場所から見える値を読む（別の部品の layout={false} に隠れない）", () => {
  const scenarios = scenario('await assertStillOnLoad(page, "grid", {});');
  const other = 'export function Other() { const layout = false; const cls = "other"; return <motion.div layout={layout} className={cls} />; }';
  const fixed = tsx(`export function Grid() { const layout = "position"; return <motion.div layout={layout} data-still-on-load="grid" />; }\n${other}`);
  assert.match(check({ sources: fixed, scenarios })[0] ?? "", /layout を条件なしで付けている/u);
  for (const props of ["layout={layout}", "{...{ layout }}"]) {
    const received = tsx(`export function Grid({ layout }) { return <motion.div ${props} />; }\n${other}`);
    assert.match(check({ sources: received })[0] ?? "", /motion の layout があるのに/u, props);
  }
  const row = tsx(`export const L = ({ items }) => items.map((item) => { const cls = "row"; return <li key={item.id} className={cls} />; });\n${other}`);
  assert.equal(check({ sources: row, stylesheets: css(".row { animation: motion-rise 200ms; }") }).length, 1);
});

test("印の名前を別の部品に使い回すと落ち、同じ部品の中の2か所は通る", () => {
  const scenarios = scenario('await assertStillOnLoad(page, "pill", {});');
  const pill = '<motion.span layoutId="pill" data-still-on-load="pill" />';
  assert.deepEqual(check({ sources: tsx(`export const A = ({ on }) => (on ? ${pill} : <b>${pill}</b>);`), scenarios }), []);
  const [problem, ...rest] = check({ sources: tsx(`export const A = () => ${pill};\nexport const B = () => ${pill};`), scenarios });
  assert.match(problem, /^data-still-on-load="pill" を別の部品にも付けている（app\/list\.tsx A、app\/list\.tsx B）/u);
  assert.deepEqual(rest, []);
});

test("印の名前が空なら、印がないのと同じに扱う", () => {
  assert.match(check({ sources: tsx('export const A = () => <motion.span layoutId="pill" data-still-on-load="" />;') })[0], /印（文字列そのまま）がない/u);
});

test("CSS のネストは読めないので落とす", () => {
  const problems = check({ sources: tsx("export const A = () => null;"), stylesheets: css(".row { &[data-arrived] { animation: motion-rise 200ms; } }") });
  assert.deepEqual(problems, ["app/styles.css .row { &[data-arrived] }: CSS のネストは検査が読めない。平らな規則に書く"]);
});

test("シナリオの名前はテンプレート文字列そのままでも読む", () => {
  const sources = tsx('export const A = () => <motion.span layoutId="pill" data-still-on-load="pill" />;');
  assert.deepEqual(check({ sources, scenarios: scenario("await assertStillOnLoad(page, `pill`, {});") }), []);
});
