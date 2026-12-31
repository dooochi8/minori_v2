import { textDraftView, type EhonDraft } from "@minori/contracts";

import { TextResultSections } from "../text-result/components";
import type { TextComposeFormProps } from "../text-generation/compose-page";
import { InputRows } from "../text-generation/input-rows";
import { StructuredComposeForm } from "../text-generation/structured-form";
import { ehonCompose } from "./definition";
import { EhonDraftBody } from "./draft-body";

function EhonOriginal({ draft }: { readonly draft: EhonDraft }) {
  const view = textDraftView("ehon", JSON.stringify(draft));
  return view.kind === "sections" ? <TextResultSections sections={view.sections} /> : null;
}

export function EhonComposeForm(props: TextComposeFormProps) {
  return (
    <StructuredComposeForm
      {...props}
      definition={ehonCompose}
      inputs={({ input, inputField, disabled, onEdit }) => <InputRows inputs={ehonCompose.inputs} inputField={inputField} values={input} disabled={disabled} onEdit={onEdit} />}
      original={(draft) => <EhonOriginal draft={draft} />}
      editorBody={EhonDraftBody}
    />
  );
}
