import { hiyariCompose } from "../hiyari-compose/definition";
import { TextFieldComposeForm } from "../text-generation/compose-form";
import { TextComposePage } from "../text-generation/compose-page";

export function meta() {
  return [
    { title: "ヒヤリハット報告 | minori" },
    { name: "description", content: "ヒヤリハットの出来事の入力と報告の下書き編集" },
  ];
}

export default function Hiyari() {
  return (
    <TextComposePage
      featureId="hiyari"
      title={["ヒヤリハットの", "報告をつくる"]}
      lede="園長に出す報告の下書きをつくります。急ぐときは、先に119番など園の決まりの対応をしてください。"
      notice={{
        summary: "AIの出力は下書きです",
        details: "急ぐときとは、頭を打った、息が苦しそう、のどにつまりかけた、けいれん、ぐったりしている、食べてはいけないものを口に入れたかもしれない、子どもが見つからない、置き去りになったなどのときです。119番や保護者への連絡など、園の決まりの対応を、報告より先にしてください。書かれた事実が正しいか、考えられる原因が合っているかは、人が確認してください。けがをした後に行政へ出す事故の報告書ではありません。できた報告を、行政や園の外へ自動で送ることはありません。生成後の下書きは自動保存され、版の保存・コピー・園内共有ができます。「報告の前に確かめること」は、「コピー」には入らず、園内共有には入ります。入力本文はURL・ブラウザストレージへ保存しません。",
      }}
      otherGardenRun={{ kind: "open" }}
      form={(props) => <TextFieldComposeForm {...props} definition={hiyariCompose} />}
    />
  );
}
