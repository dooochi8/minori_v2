import { textResultView, type TextResultLink, type TextResultSection } from "@minori/contracts";

export function TextResultAnchor({ link: { label, url } }: { readonly link: TextResultLink }) {
  return <a className="text-result__link touch-target" href={url} target="_blank" rel="noreferrer">{label}（{new URL(url).hostname}）</a>;
}

export function TextResultSections({ sections }: { readonly sections: readonly TextResultSection[] }) {
  return (
    <dl className="text-result">
      {sections.map((section) => (
        <div className="text-result__section" key={section.field}>
          <dt>{section.label}</dt>
          <dd>{section.value}</dd>
          {section.link === undefined ? null : <dd><TextResultAnchor link={section.link} /></dd>}
        </div>
      ))}
    </dl>
  );
}

export function TextResultBody({ featureId, content }: { readonly featureId: string; readonly content: string }) {
  const view = textResultView(featureId, content);
  if (view.kind === "unreadable") {
    return <p className="text-result text-result--unreadable">この結果は表示できない形式です。</p>;
  }
  return <TextResultSections sections={view.sections} />;
}
