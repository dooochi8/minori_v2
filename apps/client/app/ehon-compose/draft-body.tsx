import { decodeTextDraft, EHON_DRAFT_TEXT_MAX_LENGTH, EHON_BOOK_LABELS, EHON_BOOK_SECTIONS, EHON_BOOK_TEXT_FIELDS, ehonBookHeading, withoutEhonBook, type EhonBook, type EhonBookTextField, type EhonDraft } from "@minori/contracts";
import { useId, useRef, useState } from "react";

import { useFocusOnChange } from "../platform/use-focus-on-change.js";
import type { TextDraftBodyProps } from "../shared-form/persistent-editor";
import { TextResultAnchor } from "../text-result/components";

const SINGLE_LINE_FIELDS: readonly EhonBookTextField[] = ["title", "author", "publisher"];

interface EhonDraftEditing {
  readonly savedText: string;
  readonly draft: EhonDraft | null;
  readonly invalid: boolean;
}

function editingFrom(text: string): EhonDraftEditing {
  return { savedText: text, draft: decodeTextDraft("ehon", text), invalid: false };
}

export function EhonDraftBody({ text, disabled, copyButton, onText }: TextDraftBodyProps<"ehon">) {
  const idPrefix = useId();
  const listHeading = useRef<HTMLHeadingElement>(null);
  const [removed, setRemoved] = useState<symbol | null>(null);
  useFocusOnChange(removed, () => removed === null ? null : listHeading.current);
  const [editing, setEditing] = useState(() => editingFrom(text));
  const current = editing.savedText === text ? editing : editingFrom(text);
  if (current !== editing) setEditing(current);
  const { draft, invalid } = current;
  if (draft === null) return null;

  function publish(next: EhonDraft) {
    const nextText = JSON.stringify(next);
    const savable = decodeTextDraft("ehon", nextText) !== null;
    setEditing({ savedText: savable ? nextText : text, draft: next, invalid: !savable });
    onText(savable ? nextText : null);
  }

  function editBook(edited: EhonBook, field: EhonBookTextField, value: string) {
    if (draft === null) return;
    publish({ ...draft, books: draft.books.map((book) => book === edited ? { ...book, [field]: value } : book) });
  }

  function removeBook(book: EhonBook) {
    if (draft === null) return;
    publish(withoutEhonBook(draft, book));
    setRemoved(Symbol("removed"));
  }

  return (
    <div className="ehon-books">
      <h3 ref={listHeading} tabIndex={-1}>{`絵本（${draft.books.length}冊）`}</h3>
      {invalid ? <p role="alert">{`1つの欄は${EHON_DRAFT_TEXT_MAX_LENGTH}文字までです。短くするまで保存しません。`}</p> : null}
      {draft.note.trim() === "" ? null : <p>{draft.note}</p>}
      {EHON_BOOK_SECTIONS.map((section, index) => {
        const book = draft.books[index];
        if (book === undefined) return null;
        const heading = ehonBookHeading(index);
        const headingId = `${idPrefix}-${section}`;
        return (
          <div className="ehon-book" key={book.source_url} role="group" aria-labelledby={headingId}>
            <div className="text-draft-editor__label">
              <h4 id={headingId}>{heading}</h4>
              {copyButton(section, heading)}
            </div>
            <TextResultAnchor link={{ label: "確かめたページ", url: book.source_url }} />
            {EHON_BOOK_TEXT_FIELDS.map((field) => (
              <div className="text-draft-editor__field" key={field}>
                <div className="text-draft-editor__label"><label htmlFor={`${headingId}-${field}`}>{EHON_BOOK_LABELS[field]}</label></div>
                <textarea
                  id={`${headingId}-${field}`}
                  {...(SINGLE_LINE_FIELDS.includes(field) ? { rows: 1, className: "text-draft-editor__single-line" } : {})}
                  value={book[field]}
                  disabled={disabled}
                  onChange={(event) => editBook(book, field, event.currentTarget.value)}
                />
              </div>
            ))}
            {draft.books.length > 1 ? <button type="button" disabled={disabled} onClick={() => removeBook(book)}>この本を外す</button> : null}
          </div>
        );
      })}
    </div>
  );
}
