import { denwaCompose } from "../denwa-compose/definition";
import { TextFieldComposeForm } from "../text-generation/compose-form";
import { TextComposePage } from "../text-generation/compose-page";

export function meta() {
  return [
    { title: "保護者電話対応 | minori" },
    { name: "description", content: "保護者への電話の内容入力と台本の下書き編集" },
  ];
}

export default function Denwa() {
  return (
    <TextComposePage
      featureId="denwa"
      title={["電話の台本を", "つくる"]}
      lede="保護者への電話で話す順と、聞かれそうなことへの答え方の下書きをつくります。"
      notice={{
        summary: "AIの出力は下書きです",
        details: "頭を打った、息が苦しそう、けいれん、ぐったりしているなど、急ぐときは、台本を作らずに、119番や保護者への連絡など園の決まりの対応を先にしてください。書かれた事実が正しいか、園で決めていない約束がないかは、人が確認してください。電話の発信や録音はしません。生成後の下書きは自動保存され、版の保存・コピー・園内共有ができます。入力本文はURL・ブラウザストレージへ保存しません。",
      }}
      otherGardenRun={{ kind: "open" }}
      form={(props) => <TextFieldComposeForm {...props} definition={denwaCompose} />}
    />
  );
}
