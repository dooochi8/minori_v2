import { GEKI_OUTPUT_FIELDS, parseGekiOutput, textResultView as contractTextResultView, type TextResultView } from "@minori/contracts";
import { gekiScriptFromDraft, gekiSectionText, GEKI_SECTION_LABELS } from "../geki-compose/script.js";

function gekiResultView(content: string): TextResultView {
  const output = parseGekiOutput(content);
  if (output.kind !== "draft") return { kind: "unreadable" };
  const { script } = gekiScriptFromDraft(output.draft);
  return { kind: "sections", sections: GEKI_OUTPUT_FIELDS.map((field) => ({ field, label: GEKI_SECTION_LABELS[field], value: gekiSectionText(script, field) })) };
}

export function textResultView(featureId: string, content: string): TextResultView {
  return featureId === "geki" ? gekiResultView(content) : contractTextResultView(featureId, content);
}
