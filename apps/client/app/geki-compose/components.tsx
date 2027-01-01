import { GEKI_GRADES, GEKI_SCRIPT_LENGTHS, gekiScriptSections, textSectionsWithHeadings, type GekiInputField } from "@minori/contracts";

import type { ComposeFormProps } from "../compose-form-props";
import { ComposeField } from "../compose-field";
import { StructuredComposeForm, type StructuredInputControls } from "../text-generation/structured-form";
import { gekiCompose } from "./compose";
import { GekiChildrenCountContext, GekiDraftBody } from "./draft-body";
import { checkGekiInput, type GekiInputDraft } from "./phases";

function GekiInputs({ input, inputField, disabled, onEdit }: StructuredInputControls<GekiInputField>) {
  return (
    <>
      <div className="compose-options geki-compose-options">
        <ComposeField {...inputField("grade")} label="学年" requirement="必須">
          {(control) => (
            <select {...control} disabled={disabled} value={input.grade} onChange={(event) => onEdit("grade", event.currentTarget.value)} required>
              <option value="">選んでください</option>
              {GEKI_GRADES.map((grade) => <option key={grade} value={grade}>{grade}</option>)}
            </select>
          )}
        </ComposeField>
        <ComposeField {...inputField("children_count")} label="子どもの人数" requirement="必須" hint="1〜40人。配役の合計をこの人数に合わせます。">
          {(control) => (
            <input {...control} type="text" inputMode="numeric" disabled={disabled} value={input.children_count} onChange={(event) => onEdit("children_count", event.currentTarget.value)} placeholder="例：12" required />
          )}
        </ComposeField>
        <ComposeField {...inputField("script_length")} label="台本の長さ" requirement="必須">
          {(control) => (
            <select {...control} disabled={disabled} value={input.script_length} onChange={(event) => onEdit("script_length", event.currentTarget.value)} required>
              <option value="">選んでください</option>
              {GEKI_SCRIPT_LENGTHS.map((length) => <option key={length} value={length}>{length}</option>)}
            </select>
          )}
        </ComposeField>
      </div>

      <ComposeField {...inputField("theme")} label="物語のテーマ" requirement="必須" hint="作品名を書いても、原作のセリフや歌詞は写さず独自の展開にします。">
        {(control) => (
          <textarea {...control} disabled={disabled} value={input.theme} onChange={(event) => onEdit("theme", event.currentTarget.value)} placeholder="例：森のどうぶつのおまつり" required spellCheck="false" />
        )}
      </ComposeField>
      <ComposeField {...inputField("cast_request")} label="配役の希望" requirement="任意" className="geki-compose-optional">
        {(control) => (
          <textarea {...control} disabled={disabled} value={input.cast_request} onChange={(event) => onEdit("cast_request", event.currentTarget.value)} placeholder="例：うさぎをやりたい子が多い" spellCheck="false" />
        )}
      </ComposeField>
      <ComposeField {...inputField("notes")} label="補足" requirement="任意" className="geki-compose-optional">
        {(control) => (
          <textarea {...control} disabled={disabled} value={input.notes} onChange={(event) => onEdit("notes", event.currentTarget.value)} placeholder="例：最後にみんなで歌いたい" spellCheck="false" />
        )}
      </ComposeField>
    </>
  );
}

function childrenCountIn(input: GekiInputDraft): number | null {
  const checked = checkGekiInput(input);
  return checked.kind === "accepted" ? checked.value.childrenCount : null;
}

export function GekiComposeForm(props: ComposeFormProps) {
  return (
    <StructuredComposeForm
      {...props}
      definition={gekiCompose}
      inputs={(controls) => <GekiInputs {...controls} />}
      original={(draft) => <pre>{textSectionsWithHeadings(gekiScriptSections(draft))}</pre>}
      editorBody={GekiDraftBody}
      frameEditor={(input, editor) => <GekiChildrenCountContext value={childrenCountIn(input)}>{editor}</GekiChildrenCountContext>}
    />
  );
}
