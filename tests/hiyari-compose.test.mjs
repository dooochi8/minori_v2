import assert from "node:assert/strict";
import test from "node:test";

import { HIYARI_CONDITION_UNSETTLED, HIYARI_INJURIES, HIYARI_INJURY_UNSETTLED } from "../packages/contracts/dist/index.js";
import { hiyariCompose } from "../apps/client/dist/types/app/hiyari-compose/definition.js";
import { blankTextInputs, shownTextInputRows, textComposeRequest, textInputError } from "../apps/client/dist/types/app/text-generation/compose-definition.js";

const { APPS, byId, findAll, open } = await import("./helpers/text-compose-screen.mjs");

const { default: HiyariRoute } = await import("../apps/client/dist/types/app/routes/hiyari.js");

const { inputs, copy } = hiyariCompose;
const near = { occurred_at: "6月12日", place: "園庭", situation: "ぶつかりそうになった", injury: "けがなし" };
const filled = { ...blankTextInputs(inputs), ...near };

test("ヒヤリハット報告の画面：子どもと職員の名前を書かないように、急ぐときは園の対応を先にするように案内し、原因はAIの見立てだと伝える", () => {
  const { lede, notice } = HiyariRoute().props;
  assert.match(lede, /急ぐときは、先に119番など園の決まりの対応をしてください。/u);
  assert.match(notice.details, /急ぐときとは、頭を打った、.*子どもが見つからない、置き去りになったなどのときです。119番や保護者への連絡など/u);
  assert.match(notice.details, /「報告の前に確かめること」は、「コピー」には入らず、園内共有には入ります。/u);
  assert.match(inputs.situation.hint, /子どもや職員の名前は書かず/u);
  assert.match(inputs.situation.hint, /病気や家庭のことは、出来事に関係があるときだけ/u);
  assert.match(inputs.injury.hint, /小さなけがも「けがあり」です。/u);
  assert.match(inputs.children.hint, /名前は書かないでください。/u);
  assert.match(copy.privacyNotice, /子どもや職員の名前/u);
  assert.match(copy.run.draft, /急ぐかもしれないときは、園の決まりの対応を先に.*「まだ確かめられていません」のところを直して.*考えられる原因は、AIの見立てです。.*書いた人、書いた日は入っていない/u);
  assert.ok(HIYARI_INJURY_UNSETTLED.endsWith("まだ確かめられていません。") && HIYARI_CONDITION_UNSETTLED.endsWith("まだ確かめられていません。"), "案内の言葉で、下書きの文を探せる");
});

test("ヒヤリハット報告の画面：足りない欄と長すぎる欄を名指しし、書いていない任意の欄は送らない", () => {
  assert.deepEqual(shownTextInputRows(inputs, filled), [["occurred_at", "place"], ["situation"], ["injury", "children"], ["response"]]);
  assert.deepEqual(textInputError(hiyariCompose, blankTextInputs(inputs)), { field: "occurred_at", message: "起きた日時を入力してください。" });
  assert.deepEqual(textInputError(hiyariCompose, { ...filled, place: " " }), { field: "place", message: "起きた場所を入力してください。" });
  assert.deepEqual(textInputError(hiyariCompose, { ...filled, situation: "" }), { field: "situation", message: "何が起きそうだったか、そのときの状況を入力してください。" });
  assert.deepEqual(textInputError(hiyariCompose, { ...filled, injury: "" }), { field: "injury", message: "けがの有無を選んでください。" });
  assert.deepEqual(textInputError(hiyariCompose, { ...filled, response: "あ".repeat(501) }), { field: "response", message: "その場でしたことは500文字までです。" });
  assert.deepEqual(textComposeRequest(hiyariCompose, filled), { kind: "accepted", input: near });
});

test("ヒヤリハット報告の画面：けがの有無は、選ぶ前の状態から始まり、3つだけを決めた順に出す", async () => {
  const { container, unmount } = await open(APPS["ヒヤリハット報告"]);
  try {
    const injury = byId(container, "hiyari-injury");
    const options = findAll(injury, (node) => node.tagName === "OPTION").map((option) => [option.value, option.textContent]);
    assert.deepEqual(options, [["", "選んでください"], ...HIYARI_INJURIES.map((choice) => [choice, choice])]);
    assert.equal(blankTextInputs(inputs).injury, "", "けがの有無を先に決めておかない");
  } finally {
    unmount();
  }
});
