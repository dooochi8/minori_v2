import { otayoriCompose } from "../otayori-compose/definition";
import { TextFieldComposeForm } from "../text-generation/compose-form";
import { TextComposePage } from "../text-generation/compose-page";

export function meta() {
  return [
    { title: "お便り | minori" },
    { name: "description", content: "保護者へのお便りの材料入力と下書き編集" },
  ];
}

export default function Otayori() {
  return (
    <TextComposePage
      featureId="otayori"
      title={["お便りを", "つくる"]}
      lede="日々の様子や行事の案内から、保護者に渡すお便りの下書きをつくります。"
      notice={{
        summary: "AIの出力は下書きです",
        details: "日時・場所・持ち物と、書かれた出来事が正しいかは、人が確認してください。保護者へは送信しません。生成後の下書きは自動保存され、版の保存・コピー・園内共有ができます。「出す前に確かめること」は、「コピー」には入らず、園内共有には入ります。入力本文はURL・ブラウザストレージへ保存しません。",
      }}
      otherGardenRun={{ kind: "open" }}
      form={(props) => <TextFieldComposeForm {...props} definition={otayoriCompose} />}
    />
  );
}
