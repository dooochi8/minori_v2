import { isDeepStrictEqual } from "node:util";

import { withTextApp } from "./support/text-app.mjs";

export const feature = "ai-compose";
export const screens = ["home", "hattatsu", "runs", "run", "seisaku", "shared", "shared-artifact"];

const WRITTEN = ["考えられる背景", "関わり方の案", "環境の工夫", "記録しておくとよいこと"];
const [BACKGROUNDS, APPROACHES] = WRITTEN;
const CONSULTATION_LABEL = "相談先の案内";
const CONSULTATION = "この結果は診断ではありません。気になる様子が続くときは、まず園長や主任に相談してください。園の外では、市区町村の子育てや障害福祉の窓口、保健センター、児童発達支援センターに相談できます。";
const MEDICAL_NOTICE = "AIの結果は下書きです。使う前に内容を確かめてください。医療の診断、法的な判断、緊急時の対応の代わりにはなりません。";
const PRIVACY_NOTICE = /子どもの名前と、病気や障害の診断名が入っていないか確認してください。/u;
const GENERATED = "片づけの少し前に、そばへ行って";
const EDITED = "・片づけの5分前に、絵カードを見せて「あと3つで、おしまいにしよう」と伝える。";
const SITUATION = {
  age: "4歳児",
  scene: "片づけの時間になると、床に寝ころんで泣き、20分くらい動けなくなる。",
  usual: "積み木が好きで、一人でよく集中して遊んでいる。",
  tried: "何度も声をかけたが、もっと大きな声で泣いた。",
};
const HATTATSU = {
  id: "hattatsu", name: "発達特性サポート", heading: "関わり方を考える", labels: [...WRITTEN, CONSULTATION_LABEL],
  generateButton: "関わり方の案を生成", regenerateButton: "関わり方の案を再生成", shareButton: "管理者に共有",
};

function sharedFromApi(page, organizationId, shareId) {
  return page.evaluate(async ([garden, id]) => {
    const headers = { "X-Minori-Organization-Id": garden };
    const list = await fetch(`/api/v1/organizations/${encodeURIComponent(garden)}/shared-artifacts`, { credentials: "same-origin", headers });
    const detail = await fetch(`/api/v1/shared-artifacts/${encodeURIComponent(id)}`, { credentials: "same-origin", headers });
    return { list: list.status, items: (await list.json()).items.length, detail: detail.status };
  }, [organizationId, shareId]);
}

export default async function aiHattatsuGenerate(drive) {
  const { page, context, step, expect, seed, addMember, login, signedInHome } = drive;
  await withTextApp(drive, HATTATSU, async (app) => {
    const { user, editor, draftField, currentRunId } = app;
    await page.getByText(MEDICAL_NOTICE, { exact: true }).waitFor();
    await app.stopsWhenBlank("年齢を入力してください。");
    await page.getByRole("textbox", { name: /^困っている場面.*子どもの名前と、病気や障害の診断名は書かないでください。/u }).waitFor();

    await app.fill();
    await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
    await page.getByText(PRIVACY_NOTICE).waitFor();
    await page.getByRole("button", { name: "入力に戻る", exact: true }).click();

    const firstInput = await app.generate();
    expect(isDeepStrictEqual(firstInput, SITUATION), `送る入力は画面の4つの欄だけのはず: ${JSON.stringify(firstInput)}`);
    const firstRunId = currentRunId();
    const backgrounds = (await draftField(BACKGROUNDS).inputValue()).split("\n");
    expect(backgrounds.length >= 2 && backgrounds.every((line) => /^・.+(?:かもしれません|考えられます)。$/u.test(line)), `背景は推し量る文で2つ以上のはず: ${backgrounds.join("\n")}`);
    expect((await draftField(APPROACHES).inputValue()).includes(GENERATED), "下書きに合成の関わり方が出るはず");
    expect(await editor.getByRole("definition").textContent() === CONSULTATION, `相談先の案内は決めた文のはず: ${await editor.getByRole("definition").textContent()}`);
    expect(await editor.getByRole("textbox", { name: CONSULTATION_LABEL }).count() === 0, "相談先の案内は書きかえられないはず");
    expect(await editor.getByRole("button", { name: "園内に共有", exact: true }).count() === 0, "園の全員への共有のボタンは出ないはず");
    await step("hattatsu › ボタン「関わり方の案を生成」→ 2つ以上の背景と関わり方、決まった文の相談先の案内", { screen: "hattatsu" });

    await app.edit(APPROACHES, EDITED, 2);

    expect(await page.getByRole("button", { name: HATTATSU.regenerateButton, exact: true }).isDisabled(), "入力を変えなくても、確認しないと再生成できないはず");
    await page.getByRole("textbox", { name: /^ふだんの様子/u }).fill("");
    await page.getByRole("textbox", { name: /^これまでに試したこと/u }).fill("");
    const secondInput = await app.regenerate();
    const { usual: _usual, tried: _tried, ...required } = SITUATION;
    expect(isDeepStrictEqual(secondInput, required), `空にした任意の欄は送らないはず: ${JSON.stringify(secondInput)}`);
    expect(await draftField(APPROACHES).inputValue() === EDITED, `再生成しても直した関わり方が残るはず: ${await draftField(APPROACHES).inputValue()}`);
    await step("hattatsu › もう一度確認して「関わり方の案を再生成」→ 直した関わり方が残る", { screen: "hattatsu" });

    await app.saveVersion();
    const handedOver = [];
    for (const label of WRITTEN) handedOver.push(`■${label}\n${await draftField(label).inputValue()}`);
    const plan = [...handedOver, `■${CONSULTATION_LABEL}\n${CONSULTATION}`].join("\n\n");
    const copied = await app.copyWith("コピー");
    expect(copied === plan, `直した関わり方と相談先の案内が、見出しつきで画面の順にコピーされるはず: ${copied}`);
    await step("hattatsu › ボタン「コピー」→ 4項目と相談先の案内を見出しつきでコピー", { screen: "hattatsu" });

    const snapshot = await app.share({ includes: CONSULTATION });
    expect((await snapshot.textContent()).includes(EDITED), "共有した内容に直した関わり方が入るはず");
    await app.copiesFromShare({ button: "すべてコピー", copied: "すべての項目をコピー", text: plan });
    const sharedPath = new URL(page.url());

    const colleague = await seed({ verified: true, name: "検証 保育士" });
    await addMember(colleague, user.garden, "member");
    await context.clearCookies();
    expect(await login(colleague) === 200, "ほかの職員のログインに失敗した");
    await signedInHome();
    await page.goto("/shared");
    await page.getByRole("heading", { name: "まだ共有はありません", exact: true }).waitFor();
    const seen = await sharedFromApi(page, user.garden.organizationId, sharedPath.pathname.split("/").at(-1));
    expect(isDeepStrictEqual(seen, { list: 200, items: 0, detail: 404 }), `ほかの職員には API でも返らないはず: ${JSON.stringify(seen)}`);
    await step("shared › ほかの職員の一覧には、発達特性サポートの共有が出ない", { screen: "shared" });
    await page.goto(`${sharedPath.pathname}${sharedPath.search}`);
    await page.getByRole("heading", { level: 1 }).waitFor();
    await page.getByText("共有が見つからないか、表示する権限がありません", { exact: true }).waitFor();
    expect(!(await page.getByRole("main").textContent()).includes(EDITED), "ほかの職員が共有のURLを開いても内容は出ないはず");
    await step("shared-artifact › ほかの職員が共有のURLを開いても、内容は出ない", { screen: "shared-artifact" });

    await context.clearCookies();
    expect(await login(user) === 200, "園長のログインに失敗した");
    await signedInHome();
    await page.goto(`${sharedPath.pathname}${sharedPath.search}`);
    await app.revokesShare();

    await app.leavesOtherAppBlank();
    await app.listsOwnRuns(2);
    await app.returnsFromResult({ runId: firstRunId, generated: GENERATED, revision: 2, label: APPROACHES, value: EDITED });
  });
}
