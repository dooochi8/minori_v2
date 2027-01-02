import { EhonComposeForm } from "../ehon-compose/components";
import { TextComposePage } from "../text-generation/compose-page";
import "../text-result/styles.css";
import "../ehon-compose/styles.css";

export function meta() {
  return [
    { title: "絵本ソムリエ | minori" },
    { name: "description", content: "絵本の条件の入力と、確かめた絵本の下書き編集" },
  ];
}

export default function Ehon() {
  return (
    <TextComposePage
      featureId="ehon"
      title={["絵本を", "探す"]}
      lede="書名をウェブで確かめた絵本を、3冊まで紹介します。"
      notice={{
        summary: "AIの出力は下書きです",
        details: "書名が「確かめたページ」の題と合う本だけを出します。作者、出版社、対象の年齢はAIが書いたものなので、ページや本で人が確かめてください。いま買えるか、借りられるかは調べません。子どもに読む前に、大人が先に読んでください。3冊に届かないときは、届かなかったと書いて少なく出します。表紙の画像と本文の引用は載せません。生成後の下書きは自動保存され、版の保存・コピー・園内共有ができます。入力本文はURL・ブラウザストレージへ保存しません。",
      }}
      otherGardenRun={{ kind: "open" }}
      form={(props) => <EhonComposeForm {...props} />}
    />
  );
}
