export type ComposeScreenField<Field extends string> = Exclude<Field, "request">;

export interface ComposeCheckError<Field extends string> {
  readonly field: Field;
  readonly message: string;
}

export interface PlacedComposeError<Field extends string> {
  readonly field: ComposeScreenField<Field>;
  readonly rejected: boolean;
  readonly message: string;
}

function isScreenField<Field extends string>(fieldIds: Readonly<Record<ComposeScreenField<Field>, string>>, field: Field): field is ComposeScreenField<Field> {
  return Object.hasOwn(fieldIds, field);
}

export function placeComposeError<Field extends string>(
  { field, message }: ComposeCheckError<Field>,
  { fieldIds, firstField }: {
    readonly fieldIds: Readonly<Record<ComposeScreenField<Field>, string>>;
    readonly firstField: ComposeScreenField<Field>;
  },
): PlacedComposeError<Field> {
  return isScreenField(fieldIds, field)
    ? { field, rejected: true, message }
    : { field: firstField, rejected: false, message };
}

export type ComposeCheckState<Field extends string, Confirmed extends object = object> =
  | { readonly phase: "input"; readonly error: ComposeCheckError<Field> | null }
  | ({ readonly phase: "privacy"; readonly error: null } & Confirmed)
  | ({ readonly phase: "confirmed"; readonly error: null } & Confirmed);

export function textFieldMessage(label: string, value: string, maxLength: number): string {
  return [...value].length > maxLength ? `${label}は${maxLength}文字までです。` : `${label}を入力してください。`;
}

export interface ComposeEdit<Field extends string> {
  readonly type: "edit";
  readonly field: Field;
}

function clearedByEdit<Field extends string>(error: ComposeCheckError<Field>, edited: ComposeScreenField<Field>): boolean {
  return error.field === "request" || error.field === edited;
}

export function editedComposeCheck<Field extends string, Confirmed extends object>(
  state: ComposeCheckState<Field, Confirmed>,
  edited: ComposeScreenField<Field>,
): ComposeCheckState<Field, Confirmed> {
  if (state.phase !== "input") return { phase: "input", error: null };
  return state.error !== null && clearedByEdit(state.error, edited) ? { phase: "input", error: null } : state;
}

export function composeInputEditor<Field extends string, State>(
  setCheck: (update: (current: State) => State) => void,
  reduce: (state: State, action: ComposeEdit<Field>) => State,
): (field: Field, apply: () => void) => void {
  return (field, apply) => {
    apply();
    setCheck((current) => reduce(current, { type: "edit", field }));
  };
}
