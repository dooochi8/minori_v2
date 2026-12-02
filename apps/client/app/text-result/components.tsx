import { textResultView } from "./model.js";

export function TextResultBody({ featureId, content }: { readonly featureId: string; readonly content: string }) {
  const view = textResultView(featureId, content);
  if (view.kind === "unreadable") {
    return <p className="text-result text-result--unreadable">この結果は表示できない形式です。</p>;
  }
  return (
    <dl className="text-result">
      {view.sections.map((section) => (
        <div className="text-result__section" key={section.field}>
          <dt>{section.label}</dt>
          <dd>{section.value}</dd>
        </div>
      ))}
    </dl>
  );
}
