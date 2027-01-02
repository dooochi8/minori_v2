import { TextComposePage } from "../text-generation/compose-page";
import { GekiComposeForm } from "../geki-compose/components";
import "../geki-compose/styles.css";

export function meta() {
  return [
    { title: "劇脚本メーカー | minori" },
    { name: "description", content: "劇脚本の条件入力と台本の下書き編集" },
  ];
}

export default function Geki() {
  return (
    <TextComposePage
      featureId="geki"
      title={["劇の台本を", "つくる"]}
      lede="学年、テーマ、子どもの人数をもとに、全員に出番がある台本の下書きを作ります。"
      notice={{
        summary: "AIの出力は下書きです",
        details: "配役の人数、セリフの長さ、原作の写しがないかは人が確認してください。生成後の台本の下書きは自動保存され、版の保存・コピー・園内共有ができます。入力本文はURL・ブラウザストレージへ保存しません。",
      }}
      otherGardenRun={{ kind: "open" }}
      form={(props) => <GekiComposeForm {...props} />}
    />
  );
}
