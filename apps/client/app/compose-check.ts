export type ComposeScreenField<Field extends string> = Exclude<Field, "request">;

export interface ComposeCheckError<Field extends string> {
  readonly field: Field;
  readonly message: string;
}

export interface PlacedComposeError {
  readonly fieldId: string;
  readonly fieldRejected: boolean;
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
): PlacedComposeError {
  return isScreenField(fieldIds, field)
    ? { fieldId: fieldIds[field], fieldRejected: true, message }
    : { fieldId: fieldIds[firstField], fieldRejected: false, message };
}

export type ComposeCheckState<Field extends string, Confirmed extends object = object> =
  | { readonly phase: "input"; readonly error: ComposeCheckError<Field> | null }
  | ({ readonly phase: "privacy"; readonly error: null } & Confirmed)
  | ({ readonly phase: "confirmed"; readonly error: null } & Confirmed);

export function textFieldMessage(label: string, value: string, maxLength: number): string {
  return [...value].length > maxLength ? `${label}は${maxLength}文字までです。` : `${label}を入力してください。`;
}

export function editedComposeCheck<State extends { readonly phase: string; readonly error: unknown }>(state: State): State | { readonly phase: "input"; readonly error: null } {
  return state.phase === "input" && state.error === null ? state : { phase: "input", error: null };
}
