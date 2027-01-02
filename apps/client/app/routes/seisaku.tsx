import { seisakuCompose } from "../seisaku-compose/definition";
import { TextFieldComposeForm } from "../text-generation/compose-form";
import { TextComposePage } from "../text-generation/compose-page";

export function meta() {
  return [
    { title: "製作レシピ | minori" },
    { name: "description", content: "製作レシピの材料入力と下書き編集" },
  ];
}

export default function Seisaku() {
  return (
    <TextComposePage
      featureId="seisaku"
      title={["製作レシピを", "整える"]}
      lede="素材、対象年齢、季節をもとに、レシピの下書きを整えます。"
      notice={{
        summary: "AIの出力は下書きです",
        details: "材料と年齢の前提、安全注意は人が確認してください。生成後の下書きは自動保存され、版の保存・コピー・園内共有ができます。入力本文はURL・ブラウザストレージへ保存しません。",
      }}
      otherGardenRun={{ kind: "open" }}
      form={(props) => <TextFieldComposeForm {...props} definition={seisakuCompose} />}
    />
  );
}
