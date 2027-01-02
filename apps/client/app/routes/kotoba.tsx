import { kotobaCompose } from "../kotoba-compose/definition";
import { TextFieldComposeForm } from "../text-generation/compose-form";
import { TextComposePage } from "../text-generation/compose-page";

export function meta() {
  return [
    { title: "モンテ流言葉変換 | minori" },
    { name: "description", content: "子どもへの声かけの言い換えと下書き編集" },
  ];
}

export default function Kotoba() {
  return (
    <TextComposePage
      featureId="kotoba"
      title={["言葉を", "モンテ流に", "変える"]}
      lede="つい言いたくなる言葉から、子どもに伝わりやすい言い方を3つ考えます。"
      notice={{
        summary: "AIの出力は下書きです",
        details: "言い方が目の前の子どもに合うかは、人が確認してください。生成後の下書きは自動保存され、版の保存・コピー・園内共有ができます。入力本文はURL・ブラウザストレージへ保存しません。",
      }}
      otherGardenRun={{ kind: "open" }}
      form={(props) => <TextFieldComposeForm {...props} definition={kotobaCompose} />}
    />
  );
}
