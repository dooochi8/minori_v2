import { decodeTextDraft, decodeTextDraftFields, isTextFieldFeatureId, textResultCopyText, textResultView, TEXT_FIELDS, type GekiOutputField, type TextDraftByFeature, type TextFeatureId, type TextFieldFeatureId, type TextDocument } from "@minori/contracts";
import { TextClientError, type TextClient } from "../text-generation/client.js";

type TextFieldsByFeature = { readonly [F in TextFieldFeatureId]: (typeof TEXT_FIELDS)[F][number] } & { readonly geki: GekiOutputField };
export type TextField<F extends TextFeatureId = TextFeatureId> = TextFieldsByFeature[F];
export interface TextEditorTarget<F extends TextFeatureId = TextFeatureId> {
  readonly client: TextClient<F>;
  readonly artifactId: string;
  readonly activation: symbol;
}
export interface TextEditorSeed<F extends TextFeatureId = TextFeatureId> {
  readonly target: TextEditorTarget<F>;
  readonly value: Readonly<TextDraftByFeature[F]>;
}
export type TextEditorOperation = "autosave" | "save" | "restore" | "share" | "copy" | "revoke";
const DRAFT_UNSAVED: unique symbol = Symbol("text-editor-draft-unsaved");
const EDIT_KEPT: unique symbol = Symbol("text-editor-edit-kept");
interface TextEditorSnapshot<K extends string, F extends TextFeatureId> {
  readonly kind: K;
  readonly target: TextEditorTarget<F>;
  readonly [DRAFT_UNSAVED]: boolean;
  readonly [EDIT_KEPT]: boolean;
}
export interface TextEditorReady<F extends TextFeatureId = TextFeatureId> extends TextEditorSnapshot<"ready", F> {
  readonly draftId: string;
  readonly revision: number;
  readonly value: Readonly<TextDraftByFeature[F]>;
  readonly operation: TextEditorOperation | null;
}
export interface TextEditorKeptEdit<F extends TextFeatureId = TextFeatureId> {
  readonly target: TextEditorTarget<F>;
  readonly text: string;
}
export type TextEditorState<F extends TextFeatureId = TextFeatureId> = TextEditorSnapshot<"loading", F> | TextEditorSnapshot<"unavailable", F> | TextEditorReady<F>;

type Unnarrowed<S extends TextEditorState | null> =
  [TextEditorState["kind"]] extends [NonNullable<S>["kind"]] ? S : "未保存は kind で絞る前の TextEditorState から求める";
export function textEditorUnsaved<S extends TextEditorState | null>(state: S & Unnarrowed<S>, target: NonNullable<S>["target"] | null): boolean {
  return state !== null && state.target === target && (state[DRAFT_UNSAVED] || state[EDIT_KEPT]);
}
export function textEditorDraftUnsaved<S extends TextEditorState | null>(state: S & Unnarrowed<S>, target: NonNullable<S>["target"] | null): boolean {
  return state !== null && state.target === target && state[DRAFT_UNSAVED];
}

export function createTextEditorTarget<F extends TextFeatureId>(client: TextClient<F>, artifactId: string): TextEditorTarget<F> {
  return Object.freeze({ client, artifactId, activation: Symbol("text-editor") });
}
export function textEditorSeed<F extends TextFeatureId>(target: TextEditorTarget<F>, seed?: TextEditorSeed<F>): string | undefined {
  if (seed === undefined || seed.target !== target) return undefined;
  const text = JSON.stringify(seed.value);
  if (decodeTextDraft(target.client.scope.featureId, text) === null) throw new TextClientError("invalid");
  return text;
}
function textDiffers(featureId: TextFeatureId, text: string, savedText: string): boolean {
  if (!isTextFieldFeatureId(featureId)) return text !== savedText;
  const valueFields = decodeTextDraftFields(featureId, text);
  const savedFields = decodeTextDraftFields(featureId, savedText);
  if (valueFields === null || savedFields === null) throw new TextClientError("invalid");
  return TEXT_FIELDS[featureId].some(field => valueFields[field] !== savedFields[field]);
}
export function textEditorLoading<F extends TextFeatureId>(target: TextEditorTarget<F>): TextEditorState<F> {
  return { kind: "loading", target, [DRAFT_UNSAVED]: false, [EDIT_KEPT]: false };
}
export function textEditorUnavailable<F extends TextFeatureId>(previous: TextEditorState<F>): TextEditorState<F> {
  return { kind: "unavailable", target: previous.target, [DRAFT_UNSAVED]: previous[DRAFT_UNSAVED], [EDIT_KEPT]: previous[EDIT_KEPT] };
}
export function textEditorState<F extends TextFeatureId>(target: TextEditorTarget<F>, document: TextDocument, text: string, operation: TextEditorOperation | null = null, pendingInvalidEdit = false): TextEditorReady<F> {
  const scope = target.client.scope;
  if (document.artifact_id !== target.artifactId || document.organization_id !== scope.organizationId || document.user_id !== scope.userId || document.feature_id !== scope.featureId) throw new TextClientError("invalid");
  const value = decodeTextDraft(scope.featureId, text);
  if (value === null || decodeTextDraft(scope.featureId, document.text) === null) throw new TextClientError("invalid");
  const unsaved = pendingInvalidEdit || textDiffers(scope.featureId, text, document.text);
  return { kind: "ready", target, draftId: document.id, revision: document.revision, value: Object.freeze(value), operation, [DRAFT_UNSAVED]: unsaved, [EDIT_KEPT]: false };
}
export function textEditorKeepingEdit<F extends TextFeatureId>(state: TextEditorState<F>, kept: TextEditorKeptEdit<F> | null): TextEditorState<F> {
  return { ...state, [EDIT_KEPT]: kept?.target === state.target };
}
export function textEditorEditToKeep<F extends TextFeatureId>(kept: TextEditorKeptEdit<F> | null, target: TextEditorTarget<F>, text: string): TextEditorKeptEdit<F> | null {
  return kept?.target === target && !textDiffers(target.client.scope.featureId, kept.text, text) ? null : kept;
}
export function textEditorTextUnsaved<F extends TextFeatureId>(target: TextEditorTarget<F>, document: TextDocument, text: string): boolean {
  return textEditorState(target, document, text)[DRAFT_UNSAVED];
}
export function textEditorCopy(featureId: TextFeatureId, text: string, field?: string): string {
  const view = textResultView(featureId, text);
  if (view.kind !== "sections") throw new TextClientError("invalid");
  if (field !== undefined) {
    const section = view.sections.find(candidate => candidate.field === field);
    if (section === undefined) throw new TextClientError("invalid");
    return section.value;
  }
  const whole = textResultCopyText(featureId, text);
  if (whole === null) throw new TextClientError("invalid");
  return whole;
}

const DISCARDS_DRAFT = {
  unauthorized: true,
  consent_required: false,
  forbidden: true,
  conflict: false,
  not_found: true,
  unknown: false,
  invalid: false,
  unavailable: false,
} as const satisfies Record<TextClientError["code"], boolean>;

export function editorDiscardsDraft(code: TextClientError["code"]): boolean {
  return DISCARDS_DRAFT[code];
}
