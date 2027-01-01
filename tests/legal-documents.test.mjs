import assert from "node:assert/strict";
import { register } from "node:module";
import { readFile } from "node:fs/promises";
import test from "node:test";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));

const reactRouterPackage = new URL("../apps/client/node_modules/react-router/package.json", import.meta.url);
const reactRouterEntry = JSON.parse(await readFile(reactRouterPackage, "utf8")).exports["."].node["module-sync"];

const { createElement } = await import("../apps/client/node_modules/react/index.js");
const { renderToStaticMarkup } = await import("../apps/client/node_modules/react-dom/server.node.js");
const { MemoryRouter, Route, Routes } = await import(new URL(reactRouterEntry, reactRouterPackage).href);
const { default: Legal, meta } = await import("../apps/client/dist/types/app/routes/legal.js");
const { CONSENT_DOCUMENTS, COST_LINE_MAX_JPY, COST_LINE_MIN_JPY, DEFAULT_COST_LINES, ROLE_LABELS, SHARE_VISIBILITY_LABELS, SUPPORT_GRANT_REASON_RETENTION_DAYS } = await import("../packages/contracts/dist/index.js");
const { USAGE_AND_AUDIT_RETENTION_DAYS } = await import("../apps/api/dist/domain/retention/usage-audit-logs.js");
const { SUPPORT_RESOURCE_POLICY } = await import("../apps/api/dist/domain/support-access/conditions.js");

function render(path) {
  return renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [path] },
    createElement(Routes, null, createElement(Route, { path: "/legal/:document", element: createElement(Legal) }))));
}

function text(html) {
  return html.replace(/<br\/?>/gu, "\n").replace(/<[^>]+>/gu, "").replace(/&amp;/gu, "&");
}

function headings(html, level) {
  return [...html.matchAll(new RegExp(`<h${level}[^>]*>(.*?)</h${level}>`, "gu"))].map(([, inner]) => text(inner));
}

const DOCUMENTS = [
  {
    path: CONSENT_DOCUMENTS.terms.path,
    title: "利用規約",
    sections: Array.from({ length: 19 }, (_, index) => `第${index + 1}条`),
    placeholders: ["【外部ベータの開始日に記入】", `【要記入：将来、${ROLE_LABELS.owner}・${ROLE_LABELS.admin}に必須にする場合はその旨】`],
  },
  {
    path: CONSENT_DOCUMENTS.privacy.path,
    title: "プライバシーポリシー",
    sections: Array.from({ length: 11 }, (_, index) => `${index + 1}. `),
    placeholders: ["【外部ベータの開始日に記入】", "【要確認：正式な事業者名】", "【要確認：各事業者の保持期間】", "【要確認：保存日数】", "【要確認：Google と Anthropic の画面で、入力と生成物が園の契約者に見えないこと】", "【要確認：園の削除はまだ実装されていない】"],
  },
];

test("規約とポリシーは「仮の文書」と言わず、施行日と全ての条・項を順に出す", () => {
  for (const document of DOCUMENTS) {
    const html = render(document.path);
    const shown = text(html);
    assert.doesNotMatch(shown, /仮の文書/u, document.path);
    assert.deepEqual(headings(html, 1), [document.title], document.path);
    const sectionHeadings = headings(html, 2);
    assert.equal(sectionHeadings.length, document.sections.length, document.path);
    sectionHeadings.forEach((heading, index) => assert.ok(heading.startsWith(document.sections[index]), `${document.path}: ${heading}`));
    assert.match(shown, /施行日：【外部ベータの開始日に記入】/u, document.path);
  }
});

test("下書きの括弧書きは残し、確認メモと法的確認の囲みは載せない", () => {
  for (const document of DOCUMENTS) {
    const shown = text(render(document.path));
    for (const placeholder of document.placeholders) assert.ok(shown.includes(placeholder), `${document.path}: ${placeholder}`);
    assert.doesNotMatch(shown, /確認メモ|法的確認|⚠️|版と再同意|選択肢[ABC]|決定（2026-12-16/u, document.path);
  }
});

test("役割と共有の範囲は、画面と同じ呼び名で書き、保存値の英語を出さない", () => {
  const terms = text(render(CONSENT_DOCUMENTS.terms.path));
  const privacy = text(render(CONSENT_DOCUMENTS.privacy.path));
  for (const label of Object.values(ROLE_LABELS)) assert.ok(terms.includes(label), label);
  assert.ok(terms.includes(`「${SHARE_VISIBILITY_LABELS.organization}」または「${SHARE_VISIBILITY_LABELS.administrators}」`));
  assert.ok(privacy.includes(`${SHARE_VISIBILITY_LABELS.organization}、または${SHARE_VISIBILITY_LABELS.administrators}のみ`));
  for (const shown of [terms, privacy]) assert.doesNotMatch(shown, /\b(?:owner|admin|member)\b/u);
});

test("AI の契約者と料金の請求先は園で、預かるキーの扱いを規約とポリシーで食い違わせない", () => {
  const terms = text(render(CONSENT_DOCUMENTS.terms.path));
  const privacy = text(render(CONSENT_DOCUMENTS.privacy.path));
  const promised = [
    [terms, "園が契約した AI 事業者の料金がかかり、その事業者から園に請求されます（第11条）"],
    [terms, "に達するか、次の1回で超えるときは、画像の作成と、ウェブを検索する文章の作成を止めます"],
    [terms, `はじめは${DEFAULT_COST_LINES.stop_jpy.toLocaleString("ja-JP")}円で、${ROLE_LABELS.owner}が${COST_LINE_MIN_JPY}円から${COST_LINE_MAX_JPY.toLocaleString("ja-JP")}円までの範囲で変えられます`],
    [terms, "この額を理由に、検索しない文章の作成は止めません"],
    [terms, "使い切った枠では、文章も画像も新しく作れなくなります"],
    [terms, "運営者は、AI の料金を園や利用者から受け取りません"],
    [terms, "事業者がキーを受け付けなくなった園では"],
    [terms, "人が読むことがあるため"],
    [terms, "AI の機能の提供と、キーが使えるかの確認のためだけに使います"],
    [terms, "まだ事業者に送っていない作成は失敗になります"],
    [terms, "送った後の作成は最後まで進み、料金がかかることがあります"],
    [terms, "預かった API キーは、終了のときに削除します"],
    [terms, "請求額がこの額に収まることは保証しません"],
    [terms, `キーの登録・差し替え・削除ができるのは${ROLE_LABELS.owner}だけです`],
    [terms, "新しい作成はすぐにできなくなり、削除は取り消せません"],
    [terms, "登録した人が園を離れても、キーは園に残り、使われ続けます"],
    [terms, "API キーは除きます（第11条）"],
    [privacy, "AI 事業者（Google と Anthropic）と契約するのは園です"],
    [privacy, "園の契約の条件までは確かめられません"],
    [privacy, "知らせる額、止める額"],
    [privacy, "Google のキーが有料だと園が申告した日時"],
    [privacy, "Google へは、契約者が見る利用の記録に、入力と生成物を保存しない指定を付けて送ります"],
    [privacy, "保持することまで止めるとは限りません"],
    [privacy, `${ROLE_LABELS.member}には、機能が使えるかどうかと、使えない理由（キーの設定、止める額）を見せます。金額と、登録した人は見せません`],
    [privacy, `登録したキーそのものは、${ROLE_LABELS.owner}にも見せません`],
    [privacy, "暗号化したものは、その後もデータベースの履歴に最長7日残ります"],
    [privacy, "差し替えるか削除するまで"],
    [privacy, "API キーはすぐに削除し、取り消せません"],
    [privacy, "鍵を管理する運営者は、仕組みの上ではキーを読める立場にあります"],
  ];
  for (const [shown, sentence] of promised) assert.ok(shown.includes(sentence), sentence);
  for (const shown of [terms, privacy]) assert.doesNotMatch(shown, /外部の AI 事業者の有料の API を使い|学習に使わない条件で利用します/u, "運営者が契約する前提の文を残さない");
});

test("不具合対応で本文を見る許可の決まりは、第6項と第8項で同じ文で、第7項の期間と許可できる人は実装と合う", () => {
  const html = render(CONSENT_DOCUMENTS.privacy.path);
  const sections = new Map(html.split("<h2").slice(1).map((section) => [/>(\d+)\. /u.exec(section)?.[1], text(`<h2${section}`)]));
  const permissions = "本人の入力と生成物は本人の許可、園で共有したものと園の設定は、園長（管理者）または副管理者の許可によります。";
  assert.ok(sections.get("6").includes(`運営者が不具合対応のために本文を見る必要がある場合は、許可を得てから、期限を決めて見ます。${permissions}`));
  assert.ok(sections.get("8").includes(`本文を見るのは、許可を得た不具合対応に限り、期限を決めて見ます。${permissions}`));
  const periods = [...html.matchAll(/<th scope="row">(.*?)<\/th><td[^>]*>(.*?)<\/td>/gu)].map(([, kept, until]) => [text(kept), text(until)]);
  const written = periods.findIndex(([kept]) => kept === "サポートに見せる許可を出すときに書いた「相談の内容」");
  assert.deepEqual(periods.slice(written, written + 3), [
    ["サポートに見せる許可を出すときに書いた「相談の内容」", "許可が終わって（期限が来るか、取り消して）90日後に削除"],
    ["サポートに見せる許可の記録（だれが、いつ、何を見せたか。相談の内容を除く）", "退会か園の削除まで。操作の記録に残る分は、次の行の730日"],
    ["利用と操作の記録（本文なし）", "730日"],
  ]);
  assert.equal(USAGE_AND_AUDIT_RETENTION_DAYS, 730);
  assert.equal(SUPPORT_GRANT_REASON_RETENTION_DAYS, 90);
  for (const shared of ["shared_artifact", "organization_settings"]) assert.deepEqual([...SUPPORT_RESOURCE_POLICY[shared].grantorRoles].sort(), ["admin", "owner"], shared);
  assert.deepEqual([...SUPPORT_RESOURCE_POLICY.ai_run.grantorRoles].sort(), Object.keys(ROLE_LABELS).sort(), "AI結果は、どの役割の本人も許可できる");
  assert.deepEqual(SUPPORT_RESOURCE_POLICY.ai_run.managerRoles, [], "AI結果の許可は本人だけが扱う");
});

test("条や項を指す文は、実際にある条・項と内容を指す", () => {
  const subjects = {
    terms: { unit: "条", number: (heading) => /^第(\d+)条/u.exec(heading)?.[1], expected: { 9: /共有/u, 11: /API キー/u, 15: /退会/u } },
    privacy: { unit: "項", number: (heading) => /^(\d+)\. /u.exec(heading)?.[1], expected: { 4: /外部の事業者/u, 10: /窓口/u } },
  };
  for (const [kind, { unit, number, expected }] of Object.entries(subjects)) {
    const html = render(CONSENT_DOCUMENTS[kind].path);
    const headingOf = new Map(headings(html, 2).map((heading) => [number(heading), heading]));
    const body = text(html.replace(/<h2[^>]*>.*?<\/h2>/gu, ""));
    const referred = new Set([...body.matchAll(new RegExp(`第(\\d+)${unit}`, "gu"))].map(([, value]) => value));
    for (const value of referred) assert.match(headingOf.get(value) ?? "", expected[value] ?? /$^/u, `${kind}: 第${value}${unit}`);
    assert.deepEqual([...referred].sort(), Object.keys(expected).sort(), kind);
    assert.doesNotMatch(body, unit === "条" ? /第\d+項/u : /第\d+条/u, `${kind}: 番号の単位`);
  }
});

test("版の表示は同意の記録と同じ CONSENT_DOCUMENTS の版を使う", () => {
  for (const kind of ["terms", "privacy"]) {
    const html = render(CONSENT_DOCUMENTS[kind].path);
    assert.match(html, new RegExp(`<p class="step-label">${CONSENT_DOCUMENTS[kind].version} 版</p>`, "u"), kind);
  }
});

test("お問い合わせ先はメールのリンクで、規約とポリシーで同じ宛先を指す", () => {
  const links = DOCUMENTS.map((document) => [...render(document.path).matchAll(/href="(mailto:[^"]+)"/gu)].map(([, href]) => href));
  for (const found of links) assert.ok(found.length >= 1);
  assert.equal(new Set(links.flat()).size, 1);
});

test("表は見出しの列と行を持ち、行の見出しは最初の列で、狭い幅で縦に並べるときの列名を各セルに持つ", () => {
  const html = render(CONSENT_DOCUMENTS.privacy.path);
  const tables = [...html.matchAll(/<table>(.*?)<\/table>/gu)].map(([, inner]) => inner);
  assert.equal(tables.length, 2);
  assert.deepEqual([...html.matchAll(/<div class="legal-table" role="region" aria-label="([^"]+)" tabindex="0">/gu)].map(([, label]) => label), ["外部の事業者に送る情報", "保存する期間"]);
  assert.match(tables[0], /<th scope="col">事業者<\/th><th scope="col">送る情報<\/th><th scope="col">目的<\/th>/u);
  assert.match(tables[0], /<th scope="row">Google LLC（Gemini API）<\/th><td data-label="送る情報">AI への入力と、作成の指示、園の API キー<\/td><td data-label="目的">画像の作成、キーの確認<\/td>/u);
  assert.match(tables[0], /<th scope="row">Anthropic, PBC（Claude API）<\/th><td data-label="送る情報">AI への入力と、作成の指示、園の API キー<\/td><td data-label="目的">文章の作成、キーの確認<\/td>/u);
  assert.match(tables[1], /<th scope="row">端末に残る未送信の入力<\/th><td data-label="期間">最長7日<\/td>/u);
});

test("知らない文書の名前は「文書が見つかりません」と両方の文書へのリンクを出す", () => {
  const html = render("/legal/unknown");
  assert.deepEqual(headings(html, 1), ["文書が見つかりません"]);
  assert.match(html, /href="\/legal\/terms"/u);
  assert.match(html, /href="\/legal\/privacy"/u);
  assert.doesNotMatch(html, /施行日/u);
});

test("ページの説明文にも「仮の文書」を出さない", () => {
  assert.ok(meta().every((entry) => !Object.values(entry).some((value) => String(value).includes("仮の文書"))));
});
