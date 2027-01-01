import { ehonDraftSections, type EhonDraft } from "@minori/contracts";

import type { ComposeFormProps } from "../compose-form-props";
import { TextResultSections } from "../text-result/components";
import { InputRows } from "../text-generation/input-rows";
import { StructuredComposeForm } from "../text-generation/structured-form";
import { ehonCompose } from "./definition";
import { EhonDraftBody } from "./draft-body";

function EhonOriginal({ draft }: { readonly draft: EhonDraft }) {
  return <TextResultSections sections={ehonDraftSections(draft)} />;
}

export function EhonComposeForm(props: ComposeFormProps) {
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
