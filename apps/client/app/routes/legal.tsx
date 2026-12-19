import { CONSENT_DOCUMENTS, isConsentDocumentKind, type ConsentDocumentKind } from "@minori/contracts";
import { Fragment } from "react";
import { useParams } from "react-router";

import { LEGAL_DOCUMENT_BODIES, type LegalBlock, type LegalInline, type LegalSection } from "../legal/documents";
import { PhraseText } from "../phrase-text";
import { BrandLink } from "../brand-mark";
import "../consent/styles.css";
import "../legal/styles.css";

const TITLE_PHRASES: Record<ConsentDocumentKind, readonly string[]> = {
  terms: ["利用規約"],
  privacy: ["プライバシー", "ポリシー"],
};

export function meta() {
  return [
    { title: "利用規約とプライバシーポリシー | minori" },
    { name: "description", content: "minoriの利用規約とプライバシーポリシー" },
  ];
}

function headingPhrases(heading: string): readonly string[] {
  return heading.split(/(?=（)/u);
}

function sectionTitle(heading: string): string {
  return heading.replace(/^\d+\.\s*/u, "");
}

function InlineContent({ content }: { content: readonly LegalInline[] }) {
  return content.map((part, index) => {
    if (part.kind === "line-break") return <br key={index} />;
    if (part.kind === "mail") return <a key={index} href={`mailto:${part.address}`}>{part.label}</a>;
    return <Fragment key={index}>{part.text}</Fragment>;
  });
}

function Block({ block, label }: { block: LegalBlock; label: string }) {
  switch (block.kind) {
    case "paragraph":
      return <p><InlineContent content={block.content} /></p>;
    case "ordered-list":
      return <ol>{block.items.map((item, index) => <li key={index}><InlineContent content={item} /></li>)}</ol>;
    case "bullet-list":
      return <ul>{block.items.map((item, index) => <li key={index}><InlineContent content={item} /></li>)}</ul>;
    case "table":
      return (
        <div className="legal-table" role="region" aria-label={label} tabIndex={0}>
          <table>
            <thead><tr>{block.columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
            <tbody>
              {block.rows.map((row) => (
                <tr key={row[0]}>{row.map((cell, index) => (index === 0 ? <th key={index} scope="row">{cell}</th> : <td key={index} data-label={block.columns[index]}>{cell}</td>))}</tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

function Section({ section }: { section: LegalSection }) {
  return (
    <section>
      <h2><PhraseText phrases={headingPhrases(section.heading)} /></h2>
      {section.blocks.map((block, index) => <Block key={index} block={block} label={sectionTitle(section.heading)} />)}
    </section>
  );
}

function DocumentBody({ kind }: { kind: ConsentDocumentKind }) {
  const body = LEGAL_DOCUMENT_BODIES[kind];
  return (
    <>
      <p className="step-label">{CONSENT_DOCUMENTS[kind].version} 版</p>
      <h1 id="legal-title"><PhraseText phrases={TITLE_PHRASES[kind]} /></h1>
      <div className="legal-document__lead">
        <p className="legal-document__effective">施行日：{body.effectiveDate}</p>
        {body.lead.map((block, index) => <Block key={index} block={block} label={CONSENT_DOCUMENTS[kind].title} />)}
      </div>
      {body.sections.map((section) => <Section key={section.heading} section={section} />)}
    </>
  );
}

export default function Legal() {
  const kind = useParams().document;

  return (
    <main className="session-entry" aria-labelledby="legal-title">
      <article className="session-entry__card legal-document">
        <BrandLink size="compact" />
        {isConsentDocumentKind(kind) ? (
          <DocumentBody kind={kind} />
        ) : (
          <>
            <h1 id="legal-title"><PhraseText phrases={["文書が", "見つかりません"]} /></h1>
            <p><a href={CONSENT_DOCUMENTS.terms.path}>利用規約</a>または<a href={CONSENT_DOCUMENTS.privacy.path}>プライバシーポリシー</a>を開いてください。</p>
          </>
        )}
      </article>
    </main>
  );
}
