import { decodeTextDraft, TEXT_FIELD_LABELS, TEXT_SINGLE_LINE_INPUT_FIELDS, type TextDraftByFeature, type TextFieldFeatureId } from "@minori/contracts";

import type { ComposeCheckError, ComposeScreenField } from "../compose-check.js";
import type { LockableComposeLeaveDialogCopy } from "../compose-leave.js";
import type { TextField } from "../shared-form/persistent-editor-model.js";
import type { TextRunState } from "./hooks.js";
import { textRunView, type TextRunCopy, type TextRunView } from "./run-view.js";

export interface TextComposeInput<Name extends string> {
  readonly name: Name;
  readonly label: string;
  readonly hint?: string;
  readonly placeholder: string;
  readonly required: boolean;
  readonly multiline: boolean;
  readonly errorMessage: string;
}

export type TextComposeRow<Name extends string> = readonly [TextComposeInput<Name>, ...TextComposeInput<Name>[]];
export type TextComposeValues<Name extends string> = Readonly<Record<Name, string>>;

export type TextComposeRequest<InputField extends string> =
  | { readonly kind: "accepted"; readonly input: object }
  | { readonly kind: "rejected"; readonly field: InputField };

export interface TextComposeCopy {
  readonly inputHeading: string;
  readonly privacyNotice: string;
  readonly generatedOriginal: string;
  readonly manualHeading: string;
  readonly generateHeading: string;
  readonly generateNote: string;
  readonly generateButton: string;
  readonly regenerateButton: string;
  readonly leaveDiscards: string;
  readonly run: TextRunCopy;
}

export interface TextComposeDefinition<F extends TextFieldFeatureId, InputField extends string> {
  readonly featureId: F;
  readonly inputRows: readonly [TextComposeRow<ComposeScreenField<InputField>>, ...TextComposeRow<ComposeScreenField<InputField>>[]];
  readonly toRequest: (values: TextComposeValues<ComposeScreenField<InputField>>) => TextComposeRequest<InputField>;
  readonly outputs: readonly TextField<F>[];
  readonly outputMaxLength: number;
  readonly copy: TextComposeCopy;
}

function hasEveryKey<Key extends string>(keys: readonly Key[], record: Partial<Record<Key, string>>): record is Record<Key, string> {
  return keys.every((key) => Object.hasOwn(record, key));
}

function recordOf<Key extends string>(keys: readonly Key[], value: (key: Key) => string): Record<Key, string> {
  const record: Partial<Record<Key, string>> = {};
  for (const key of keys) record[key] = value(key);
  if (!hasEveryKey(keys, record)) throw new Error("TEXT_COMPOSE_FIELDS_INCOMPLETE");
  return record;
}

export function textComposeInputs<F extends TextFieldFeatureId, InputField extends string>({ inputRows }: TextComposeDefinition<F, InputField>): readonly TextComposeInput<ComposeScreenField<InputField>>[] {
  return inputRows.flat();
}

export function blankTextInputs<F extends TextFieldFeatureId, InputField extends string>(definition: TextComposeDefinition<F, InputField>): TextComposeValues<ComposeScreenField<InputField>> {
  return recordOf(textComposeInputs(definition).map(({ name }) => name), () => "");
}

export function textInputIds<F extends TextFieldFeatureId, InputField extends string>(definition: TextComposeDefinition<F, InputField>): Readonly<Record<ComposeScreenField<InputField>, string>> {
  return recordOf(textComposeInputs(definition).map(({ name }) => name), (name) => `${definition.featureId}-${name.replaceAll("_", "-")}`);
}

export function textInputError<F extends TextFieldFeatureId, InputField extends string>(
  definition: TextComposeDefinition<F, InputField>,
  values: TextComposeValues<ComposeScreenField<InputField>>,
): ComposeCheckError<InputField> | null {
  const request = definition.toRequest(values);
  if (request.kind === "accepted") return null;
  const input = textComposeInputs(definition).find(({ name }) => name === request.field);
  return { field: request.field, message: input?.errorMessage ?? "入力内容を確認してください。" };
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

export function blankTextDraft<F extends TextFieldFeatureId, InputField extends string>({ featureId, outputs }: TextComposeDefinition<F, InputField>): TextDraftByFeature[F] {
  const draft = decodeTextDraft(featureId, JSON.stringify(recordOf(outputs, () => "")));
  if (draft === null) throw new Error(`TEXT_COMPOSE_OUTPUTS_MISMATCH: ${featureId}`);
  return draft;
}

export function editTextDraft<F extends TextFieldFeatureId>(draft: TextDraftByFeature[F], field: TextField<F>, value: string): TextDraftByFeature[F] {
  return { ...draft, [field]: value };
}

export function oversizedTextField<F extends TextFieldFeatureId, InputField extends string>({ outputs, outputMaxLength }: TextComposeDefinition<F, InputField>, draft: Readonly<TextDraftByFeature[F]>): TextField<F> | null {
  return outputs.find((field) => [...textDraftValue(draft, field)].length > outputMaxLength) ?? null;
}

export function textComposeRunView<F extends TextFieldFeatureId, InputField extends string>({ featureId, outputs, copy }: TextComposeDefinition<F, InputField>, state: TextRunState<F>): TextRunView<TextDraftByFeature[F]> {
  return textRunView(state, {
    featureId,
    copy: copy.run,
    readDraft: (content) => {
      const draft = decodeTextDraft(featureId, content);
      return draft !== null && outputs.every((field) => textDraftValue<F>(draft, field).trim().length > 0) ? draft : null;
    },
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
