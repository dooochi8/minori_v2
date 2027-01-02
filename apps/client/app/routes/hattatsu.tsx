import { hattatsuCompose } from "../hattatsu-compose/definition";
import { TextFieldComposeForm } from "../text-generation/compose-form";
import { TextComposePage } from "../text-generation/compose-page";

export function meta() {
  return [
    { title: "発達特性サポート | minori" },
    { name: "description", content: "困っている場面の入力と、関わり方の案の下書き編集" },
  ];
}

export default function Hattatsu() {
  return (
    <TextComposePage
      featureId="hattatsu"
      title={["関わり方を", "考える"]}
      lede="困っている場面から、考えられる背景と関わり方の下書きをつくります。診断はしません。急ぐときは、先に119番など園の決まりの対応をしてください。"
      notice={{
        summary: "AIの出力は下書きです",
        details: "医療の診断の代わりにはなりません。「考えられる背景」は、いくつかの見方です。1つに決めず、子どもの様子と見くらべてください。けいれんしている、呼んでも反応がない、息が苦しそう、頭を強く打ったときは、ここで案をつくらず、すぐに119番など、園の決まりの対応をしてください。大人から傷つけられているかもしれないときは、すぐに園長か主任に伝えてください。できた案を園の外へ自動で送ることはありません。生成後の下書きは自動保存され、版の保存・コピー・共有ができます。共有した内容を見られるのは、園長（管理者）と副管理者、共有した本人だけです。全体の「コピー」には「相談先の案内」も入ります。「関わり方の案をコピー」のように1つずつコピーすると入りません。入力本文はURL・ブラウザストレージへ保存しません。",
      }}
      otherGardenRun={{ kind: "open" }}
      form={(props) => <TextFieldComposeForm {...props} definition={hattatsuCompose} />}
    />
  );
}
