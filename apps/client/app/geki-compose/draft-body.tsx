import { createContext, useContext, useState } from "react";
import { decodeTextDraft, GEKI_CHILDREN_MAX, GEKI_LINES_PER_SCENE_MAX, GEKI_SCENES_MAX, GEKI_TEXT_MAX_LENGTH } from "@minori/contracts";

import type { TextDraftBodyProps } from "../shared-form/persistent-editor";
import { editGeki, gekiDraftText, gekiEditorFromDraft, gekiScriptNotices, type GekiEdit, type GekiEditor } from "./script";
import { GekiScriptEditor } from "./script-editor";

interface GekiDraftEditing {
  readonly savedText: string;
  readonly editor: GekiEditor;
  readonly invalid: boolean;
}

function editingFrom(text: string): GekiDraftEditing | null {
  const draft = decodeTextDraft("geki", text);
  return draft === null ? null : { savedText: text, editor: gekiEditorFromDraft(draft), invalid: false };
}

export const GekiChildrenCountContext = createContext<number | null>(null);

export function GekiDraftBody({ text, disabled, copyDisabled, copiedField, onText, onCopy }: TextDraftBodyProps<"geki">) {
  const childrenCount = useContext(GekiChildrenCountContext);
  const [editing, setEditing] = useState(() => editingFrom(text));
  const current = editing?.savedText === text ? editing : editingFrom(text);
  if (current !== editing) setEditing(current);
  if (current === null) return null;

  function edit(change: GekiEdit) {
    if (current === null) return;
    const editor = editGeki(current.editor, change);
    if (editor === current.editor) return;
    const nextText = gekiDraftText(editor.script);
    setEditing({ savedText: nextText ?? current.savedText, editor, invalid: nextText === null });
    onText(nextText);
  }

  const notices = [
    ...(current.invalid ? [`空欄（題名・あらすじ・役名・役の説明・セリフ・演出メモ）や、人数・数の上限（役${GEKI_CHILDREN_MAX}・場面${GEKI_SCENES_MAX}・1場面のセリフ${GEKI_LINES_PER_SCENE_MAX}、1欄${GEKI_TEXT_MAX_LENGTH}文字まで）を直すまで保存しません。`] : []),
    ...gekiScriptNotices(current.editor.script, childrenCount),
  ];
  return <GekiScriptEditor script={current.editor.script} disabled={disabled} copyDisabled={copyDisabled} copiedField={copiedField} notices={notices} onEdit={edit} onCopy={onCopy} />;
}
