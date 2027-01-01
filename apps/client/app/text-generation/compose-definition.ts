import { decodeTextDraft, TEXT_FIELD_LABELS, TEXT_FIELDS, TEXT_SINGLE_LINE_INPUT_FIELDS, type AiRunFeatureId, type TextDraftByFeature, type TextFieldFeatureId } from "@minori/contracts";

import { textFieldMessage, type ComposeCheckError, type ComposeScreenField } from "../compose-check.js";
import type { LockableComposeLeaveDialogCopy } from "../compose-leave.js";
import type { TextField } from "../shared-form/persistent-editor-model.js";
import type { TextRunState } from "./hooks.js";
import { textRunView, type TextRunCopy, type TextRunView } from "./run-view.js";

interface TextComposeInputBase<Name extends string> {
  readonly label: string;
  readonly hint?: string;
  readonly required: boolean;
  readonly besidePrevious?: true;
  readonly shownWhen?: { readonly input: Name; readonly is: string };
}

export interface TextComposeWrittenInput<Name extends string = string> extends TextComposeInputBase<Name> {
  readonly placeholder: string;
  readonly multiline: boolean;
  readonly maxLength: number;
}

export interface TextComposeChoiceInput<Name extends string = string> extends TextComposeInputBase<Name> {
  readonly choices: readonly string[];
}

export type TextComposeInput<Name extends string = string> = TextComposeWrittenInput<Name> | TextComposeChoiceInput<Name>;
export type TextComposeInputs<Name extends string> = Readonly<Record<Name, TextComposeInput<Name>>>;
export type TextComposeValues<Name extends string> = Readonly<Record<Name, string>>;
type NoOutputNames<F extends TextFieldFeatureId> = { readonly [Field in TextField<F>]?: undefined };

export type TextComposeRequest<InputField extends string, Input extends object = object> =
  | { readonly kind: "accepted"; readonly input: Input }
  | { readonly kind: "rejected"; readonly field: InputField };

type TextOutputParse<Draft> =
  | { readonly kind: "draft"; readonly draft: Draft }
  | { readonly kind: "empty" | "schema_invalid" };

export interface TextComposeCopy {
  readonly inputHeading: string;
  readonly inputNote: string;
  readonly privacyNotice: string;
  readonly manualHeading: string;
  readonly generateHeading: string;
  readonly generateNote: string;
  readonly generateButton: string;
  readonly regenerateButton: string;
  readonly leaveDiscards: string;
  readonly run: TextRunCopy;
}

export interface TextComposeInputPart<InputField extends string, Input extends object = object> {
  readonly inputs: TextComposeInputs<ComposeScreenField<InputField>>;
  readonly toRequest: (values: TextComposeValues<ComposeScreenField<InputField>>) => TextComposeRequest<InputField, Input>;
}

export interface TextComposeDefinition<F extends TextFieldFeatureId, InputField extends string> extends TextComposeInputPart<InputField> {
  readonly featureId: F;
  readonly inputs: TextComposeInputs<ComposeScreenField<InputField>> & NoOutputNames<F>;
  readonly parseOutput: (content: string) => TextOutputParse<TextDraftByFeature[F]>;
  readonly outputMaxLength: number;
  readonly confirmsEverySend?: true;
  readonly copy: TextComposeCopy;
}

const OUTPUT_FIELDS: { readonly [F in TextFieldFeatureId]: readonly TextField<F>[] } = TEXT_FIELDS;

export function textInputNames<Name extends string>(inputs: TextComposeInputs<Name>): readonly [Name, ...Name[]] {
  const names: Name[] = [];
  for (const name in inputs) names.push(name);
  const [first, ...rest] = names;
  if (first === undefined) throw new Error("TEXT_COMPOSE_INPUTS_EMPTY");
  return [first, ...rest];
}

export function shownTextInputNames<Name extends string>(inputs: TextComposeInputs<Name>, values: TextComposeValues<Name>): readonly Name[] {
  return textInputNames(inputs).filter((name) => {
    const { shownWhen } = inputs[name];
    return shownWhen === undefined || values[shownWhen.input] === shownWhen.is;
  });
}

export function textInputRows<Name extends string>(inputs: TextComposeInputs<Name>): readonly (readonly Name[])[] {
  return textInputNames(inputs).reduce<readonly (readonly Name[])[]>((rows, name) => {
    const previous = rows.at(-1);
    return inputs[name].besidePrevious && previous !== undefined ? [...rows.slice(0, -1), [...previous, name]] : [...rows, [name]];
  }, []);
}

export function shownTextInputRows<Name extends string>(inputs: TextComposeInputs<Name>, values: TextComposeValues<Name>): readonly (readonly Name[])[] {
  const shown = shownTextInputNames(inputs, values);
  return textInputRows(inputs).map((row) => row.filter((name) => shown.includes(name))).filter((row) => row.length > 0);
}

export function unchosenLabel({ required }: TextComposeChoiceInput): string {
  return required ? "選んでください" : "指定なし";
}

function hasNamesOf<Name extends string>(inputs: TextComposeInputs<Name>, texts: Partial<Record<Name, string>>): texts is Record<Name, string> {
  return textInputNames(inputs).every((name) => texts[name] !== undefined);
}

function textPerInput<Name extends string>(inputs: TextComposeInputs<Name>, textOf: (name: Name) => string): Record<Name, string> {
  const texts: Partial<Record<Name, string>> = {};
  for (const name of textInputNames(inputs)) texts[name] = textOf(name);
  if (!hasNamesOf(inputs, texts)) throw new Error("TEXT_COMPOSE_INPUTS_INCOMPLETE");
  return texts;
}

export function blankTextInputs<Name extends string>(inputs: TextComposeInputs<Name>): TextComposeValues<Name> {
  return textPerInput(inputs, () => "");
}

export function shownTextValues<Name extends string>(inputs: TextComposeInputs<Name>, values: TextComposeValues<Name>): TextComposeValues<Name> {
  const shown = shownTextInputNames(inputs, values);
  return textPerInput(inputs, (name) => shown.includes(name) ? values[name] : "");
}

export function textComposeRequest<InputField extends string, Input extends object = object>(
  { inputs, toRequest }: TextComposeInputPart<InputField, Input>,
  values: TextComposeValues<ComposeScreenField<InputField>>,
): TextComposeRequest<InputField, Input> {
  return toRequest(shownTextValues<ComposeScreenField<InputField>>(inputs, values));
}

export function textInputIds<Name extends string>(featureId: AiRunFeatureId, inputs: TextComposeInputs<Name>): Readonly<Record<Name, string>> {
  return textPerInput(inputs, (name) => `${featureId}-${name.replaceAll("_", "-")}`);
}

export function textInputError<InputField extends string>(
  definition: TextComposeInputPart<InputField>,
  values: TextComposeValues<ComposeScreenField<InputField>>,
): ComposeCheckError<InputField> | null {
  const request = textComposeRequest(definition, values);
  return request.kind === "accepted" ? null : rejectedInputError(definition, request.field, values);
}

export function rejectedInputError<InputField extends string>(
  { inputs }: TextComposeInputPart<InputField>,
  field: InputField,
  values: TextComposeValues<ComposeScreenField<InputField>>,
): ComposeCheckError<InputField> {
  const rejected = textInputNames(inputs).find((name) => name === field);
  if (rejected === undefined) return { field, message: "入力内容を確認してください。" };
  const input = inputs[rejected];
  return { field, message: "choices" in input ? `${input.label}を選んでください。` : textFieldMessage(input.label, values[rejected], input.maxLength) };
}

export function textOutputFields<F extends TextFieldFeatureId>(featureId: F): readonly TextField<F>[] {
  return OUTPUT_FIELDS[featureId];
}

export function textOutputLabel<F extends TextFieldFeatureId>(featureId: F, field: TextField<F>): string {
  return TEXT_FIELD_LABELS[featureId][field];
}

export function textOutputIsSingleLine<F extends TextFieldFeatureId>(featureId: F, field: TextField<F>): boolean {
  return TEXT_SINGLE_LINE_INPUT_FIELDS[featureId].includes(field);
}

export function textDraftValue<F extends TextFieldFeatureId>(draft: Readonly<TextDraftByFeature[F]>, field: TextField<F>): string {
  const value: unknown = Reflect.get(draft, field);
  if (typeof value !== "string") throw new Error(`TEXT_DRAFT_FIELD_MISSING: ${field}`);
  return value;
}

export function blankTextDraft<F extends TextFieldFeatureId>(featureId: F): TextDraftByFeature[F] {
  const draft = decodeTextDraft(featureId, JSON.stringify(Object.fromEntries(textOutputFields(featureId).map((field) => [field, ""]))));
  if (draft === null) throw new Error(`TEXT_DRAFT_BLANK_REJECTED: ${featureId}`);
  return draft;
}

export function editTextDraft<F extends TextFieldFeatureId>(draft: TextDraftByFeature[F], field: TextField<F>, value: string): TextDraftByFeature[F] {
  return { ...draft, [field]: value };
}

export interface TextDraftEdits<F extends TextFieldFeatureId> {
  readonly draft: Readonly<TextDraftByFeature[F]>;
  readonly fields: readonly TextField<F>[];
}

export function textDraftEdits<F extends TextFieldFeatureId>(featureId: F, draft: Readonly<TextDraftByFeature[F]>, original: Readonly<TextDraftByFeature[F]>): TextDraftEdits<F> | null {
  const fields = textOutputFields(featureId).filter((field) => textDraftValue<F>(draft, field) !== textDraftValue<F>(original, field));
  return fields.length === 0 ? null : { draft, fields };
}

export function applyTextDraftEdits<F extends TextFieldFeatureId>(generated: TextDraftByFeature[F], { draft, fields }: TextDraftEdits<F>): TextDraftByFeature[F] {
  return fields.reduce<TextDraftByFeature[F]>((merged, field) => editTextDraft<F>(merged, field, textDraftValue<F>(draft, field)), generated);
}

export function oversizedTextField<F extends TextFieldFeatureId>(featureId: F, maxLength: number, draft: Readonly<TextDraftByFeature[F]>): TextField<F> | null {
  return textOutputFields(featureId).find((field) => [...textDraftValue<F>(draft, field)].length > maxLength) ?? null;
}

export function textComposeRunView<F extends TextFieldFeatureId, InputField extends string>({ featureId, parseOutput, copy }: TextComposeDefinition<F, InputField>, state: TextRunState<F>): TextRunView<TextDraftByFeature[F]> {
  return textRunView(state, {
    featureId,
    copy: copy.run,
    readDraft: (content) => parseOutput(content).kind === "draft" ? decodeTextDraft(featureId, content) : null,
  });
}

export function textLeaveDialogCopy<F extends TextFieldFeatureId, InputField extends string>({ featureId, copy }: TextComposeDefinition<F, InputField>): LockableComposeLeaveDialogCopy {
  return {
    prefix: featureId,
    navigationLead: "この編集画面から移動すると",
    discardedInput: copy.leaveDiscards,
    afterDiscard: "生成後の下書きは、保存済みと表示された内容まで残ります。必要な変更が保存されたことを確認してください。",
    lockedNotice: "保存・復元などの操作が終わってから移動できます。",
  };
}
