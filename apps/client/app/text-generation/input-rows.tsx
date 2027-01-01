import { ComposeField, type ComposeFieldBinding } from "../compose-field";
import { shownTextInputRows, unchosenLabel, type TextComposeInput, type TextComposeInputs, type TextComposeValues } from "./compose-definition";

function InputField({ input, binding, noteId, value, disabled, onEdit }: {
  readonly input: TextComposeInput;
  readonly binding: ComposeFieldBinding;
  readonly noteId: string | undefined;
  readonly value: string;
  readonly disabled: boolean;
  readonly onEdit: (value: string) => void;
}) {
  const shared = { value, disabled, required: input.required } as const;
  return (
    <ComposeField {...binding} noteId={noteId} label={input.label} requirement={input.required ? "必須" : "任意"} hint={input.hint}>
      {(control) => {
        if ("choices" in input) {
          return (
            <select {...control} {...shared} onChange={(event) => onEdit(event.currentTarget.value)}>
              <option value="">{unchosenLabel(input)}</option>
              {input.choices.map((choice) => <option key={choice} value={choice}>{choice}</option>)}
            </select>
          );
        }
        const written = { ...shared, placeholder: input.placeholder, spellCheck: "false" } as const;
        return input.multiline
          ? <textarea {...control} {...written} onChange={(event) => onEdit(event.currentTarget.value)} />
          : <input {...control} {...written} type="text" onChange={(event) => onEdit(event.currentTarget.value)} />;
      }}
    </ComposeField>
  );
}

export function InputRows<Name extends string>({ inputs, inputField, noteId, values, disabled, onEdit }: {
  readonly inputs: TextComposeInputs<Name>;
  readonly inputField: (name: Name) => ComposeFieldBinding;
  readonly noteId?: string | undefined;
  readonly values: TextComposeValues<Name>;
  readonly disabled: boolean;
  readonly onEdit: (name: Name, value: string) => void;
}) {
  return shownTextInputRows(inputs, values).map((row) => {
    const fields = row.map((name) => (
      <InputField key={name} input={inputs[name]} binding={inputField(name)} noteId={noteId} value={values[name]} disabled={disabled} onEdit={(value) => onEdit(name, value)} />
    ));
    return row.length === 1 ? fields : <div className="compose-options" key={row.join(" ")}>{fields}</div>;
  });
}
