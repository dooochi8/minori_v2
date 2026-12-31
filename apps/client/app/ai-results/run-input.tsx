import { runInputView, type RunInputRecord, type RunInputView } from "@minori/contracts";

import { TextResultSections } from "../text-result/components";

const RUN_INPUT_NOTICES: Readonly<Record<Exclude<RunInputView["kind"], "sections">, string>> = {
  missing: "入力内容は残っていません。保持期限を過ぎると表示できなくなります。",
  unsupported: "このアプリの入力内容の表示には対応していません。",
  unreadable: "この入力内容は表示できない形式です。",
};

export function RunInputContent({ featureId, input }: { readonly featureId: string; readonly input: RunInputRecord | null }) {
  const view = runInputView(featureId, input);
  return view.kind === "sections"
    ? <TextResultSections sections={view.sections} />
    : <p className="text-result text-result--unreadable">{RUN_INPUT_NOTICES[view.kind]}</p>;
}
