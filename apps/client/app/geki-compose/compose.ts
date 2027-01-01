import { gekiInputToWire, type GekiInputField } from "@minori/contracts";

import type { StructuredComposeDefinition } from "../text-generation/structured-definition.js";
import { gekiComposeCopy, gekiLeaveDialogCopy, gekiRunCopy } from "./copy.js";
import { checkGekiInput, createGekiInputDraft } from "./phases.js";

export const gekiCompose: StructuredComposeDefinition<"geki", GekiInputField> = {
  featureId: "geki",
  fieldIds: {
    grade: "geki-grade",
    children_count: "geki-children-count",
    script_length: "geki-script-length",
    theme: "geki-theme",
    cast_request: "geki-cast-request",
    notes: "geki-notes",
  },
  firstField: "grade",
  blankInput: createGekiInputDraft(),
  request(input) {
    const checked = checkGekiInput(input);
    return checked.kind === "accepted" ? { kind: "accepted", input: gekiInputToWire(checked.value) } : checked;
  },
  runCopy: gekiRunCopy,
  leaveDialog: gekiLeaveDialogCopy,
  copy: gekiComposeCopy,
};
