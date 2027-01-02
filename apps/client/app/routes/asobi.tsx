import { asobiCompose } from "../asobi-compose/definition";
import { TextFieldComposeForm } from "../text-generation/compose-form";
import { TextComposePage } from "../text-generation/compose-page";

export function meta() {
  return [
    { title: "保育あそび提案 | minori" },
    { name: "description", content: "遊びの条件の入力と、遊びの案の下書き編集" },
  ];
}

export default function Asobi() {
  return (
    <TextComposePage
      featureId="asobi"
      title={["遊びの案を", "つくる"]}
      lede="年齢・場所・人数に合わせて、3つの遊びと安全の注意の下書きをつくります。"
      notice={{
        summary: "AIの出力は下書きです",
        details: "安全の注意は、すべての危険を書いたものではありません。遊ぶ前に、道具の大きさ、床や地面、広さ、アレルギー、子どもの体調を、人が確認してください。具合が悪い子やけがをした子がいるときは、遊びより先に園の決まりの対応をしてください。頭を打った、息が苦しそう、けいれんしている、ぐったりしているときは、遊びの案をつくらず、すぐに119番や保護者への連絡など、園の決まりの対応をしてください。水を使う遊びは、見守るだけの職員を決められるときだけにしてください。できた案を園の外へ自動で送ることはありません。生成後の下書きは自動保存され、版の保存・コピー・園内共有ができます。全体の「コピー」と園内共有には、「安全の注意」も入ります。「定番の遊びをコピー」のように1つずつコピーすると、「安全の注意」は入りません。入力本文はURL・ブラウザストレージへ保存しません。",
      }}
      otherGardenRun={{ kind: "open" }}
      form={(props) => <TextFieldComposeForm {...props} definition={asobiCompose} />}
    />
  );
}
