import { TextComposePage } from "../text-generation/compose-page";
import { YourokuComposeForm } from "../youroku-compose/components";
import "../youroku-compose/styles.css";

export function meta() {
  return [
    { title: "指導要録 | minori" },
    { name: "description", content: "指導要録の文案と校正を下書きとして整える" },
  ];
}

export default function Youroku() {
  return (
    <TextComposePage
      featureId="youroku"
      title={["指導要録を", "整える"]}
      lede="学年と今年のエピソード、任意の前年度記録を入力し、文案と校正を整えます。"
      notice={{
        summary: "入力にない成長や診断は加えません",
        details: "人の確認前は下書きとして扱います。公開状態を確認してから生成します。結果と編集内容は人が確認してください。完成や提出済みにはしません。生成後の文案と校正は自動保存されます。版の保存・コピー・園内共有の前にも内容を確認してください。",
      }}
      otherGardenRun={{ kind: "block", message: "園と実行結果が一致しません。所属する園を選び直してください。" }}
      form={(props) => <YourokuComposeForm {...props} />}
    />
  );
}
