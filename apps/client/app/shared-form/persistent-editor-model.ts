import { decodeTextDraft, decodeTextDraftFields, isTextFieldFeatureId, textDraftView, textResultCopyText, TEXT_FIELDS, textSectionText, type EhonBookSection, type GekiOutputField, type TextDraftByFeature, type TextFeatureId, type TextFieldFeatureId, type TextDocument, type TextResultSection } from "@minori/contracts";
import { TextClientError, type TextClient } from "../text-generation/client.js";

type TextFieldsByFeature = { readonly [F in TextFieldFeatureId]: (typeof TEXT_FIELDS)[F][number] } & { readonly geki: GekiOutputField; readonly ehon: EhonBookSection };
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
const UNSAVED: unique symbol = Symbol("text-editor-unsaved");
const EDIT_BEFORE_RELOAD: unique symbol = Symbol("text-editor-edit-before-reload");
const OPERATION: unique symbol = Symbol("text-editor-operation");
interface TextEditorSnapshot<K extends string, F extends TextFeatureId> {
  readonly kind: K;
  readonly target: TextEditorTarget<F>;
  readonly [UNSAVED]: boolean;
  readonly [EDIT_BEFORE_RELOAD]: boolean;
}
export interface TextEditorReady<F extends TextFeatureId = TextFeatureId> extends TextEditorSnapshot<"ready", F> {
  readonly draftId: string;
  readonly revision: number;
  readonly value: Readonly<TextDraftByFeature[F]>;
  readonly [OPERATION]: TextEditorOperation | null;
}
export interface TextEditBeforeReload<F extends TextFeatureId = TextFeatureId> {
  readonly target: TextEditorTarget<F>;
  readonly text: string;
}
export type TextEditorState<F extends TextFeatureId = TextFeatureId> = TextEditorSnapshot<"loading", F> | TextEditorSnapshot<"unavailable", F> | TextEditorReady<F>;

type Unnarrowed<S extends TextEditorState | null> =
  [TextEditorState["kind"]] extends [NonNullable<S>["kind"]] ? S : "未保存は kind で絞る前の TextEditorState から求める";
export function textEditorUnsaved<S extends TextEditorState | null>(state: S & Unnarrowed<S>, target: NonNullable<S>["target"] | null): boolean {
  return state !== null && state.target === target && (state[UNSAVED] || state[EDIT_BEFORE_RELOAD]);
}
export function textEditorUnsavedExceptEditBeforeReload<S extends TextEditorState | null>(state: S & Unnarrowed<S>, target: NonNullable<S>["target"] | null): boolean {
  return state !== null && state.target === target && state[UNSAVED];
}
export function textEditorOperating<F extends TextFeatureId>(state: TextEditorState<F> | null, target: TextEditorTarget<F> | null): boolean {
  return state?.kind === "ready" && state.target === target && state[OPERATION] !== null;
}
export function replaceableTextEditor<F extends TextFeatureId>(state: TextEditorState<F> | null, target: TextEditorTarget<F> | null): TextEditorReady<F> | null {
  return state?.kind === "ready" && state.target === target && state[OPERATION] === null && !state[EDIT_BEFORE_RELOAD] ? state : null;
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
  return { kind: "loading", target, [UNSAVED]: false, [EDIT_BEFORE_RELOAD]: false };
}
export function textEditorUnavailable<F extends TextFeatureId>(previous: TextEditorState<F>): TextEditorState<F> {
  return { kind: "unavailable", target: previous.target, [UNSAVED]: previous[UNSAVED], [EDIT_BEFORE_RELOAD]: previous[EDIT_BEFORE_RELOAD] };
}
export function textEditorState<F extends TextFeatureId>(target: TextEditorTarget<F>, document: TextDocument, text: string, operation: TextEditorOperation | null = null, pendingInvalidEdit = false): TextEditorReady<F> {
  const scope = target.client.scope;
  if (document.artifact_id !== target.artifactId || document.organization_id !== scope.organizationId || document.user_id !== scope.userId || document.feature_id !== scope.featureId) throw new TextClientError("invalid");
  const value = decodeTextDraft(scope.featureId, text);
  if (value === null || decodeTextDraft(scope.featureId, document.text) === null) throw new TextClientError("invalid");
  const unsaved = pendingInvalidEdit || textDiffers(scope.featureId, text, document.text);
  return { kind: "ready", target, draftId: document.id, revision: document.revision, value: Object.freeze(value), [OPERATION]: operation, [UNSAVED]: unsaved, [EDIT_BEFORE_RELOAD]: false };
}
export function withEditBeforeReload<F extends TextFeatureId>(state: TextEditorState<F>, edit: TextEditBeforeReload<F> | null): TextEditorState<F> {
  return { ...state, [EDIT_BEFORE_RELOAD]: edit?.target === state.target };
}
export function editBeforeReloadUnlessIn<F extends TextFeatureId>(text: string, edit: TextEditBeforeReload<F> | null, target: TextEditorTarget<F>): TextEditBeforeReload<F> | null {
  return edit?.target === target && textDiffers(target.client.scope.featureId, edit.text, text) ? edit : null;
}
export function textEditorTextUnsaved<F extends TextFeatureId>(target: TextEditorTarget<F>, document: TextDocument, text: string): boolean {
  return textEditorState(target, document, text)[UNSAVED];
}
export function textEditorSections(featureId: TextFeatureId, text: string): readonly TextResultSection[] {
  const view = textDraftView(featureId, text);
  if (view.kind !== "sections") throw new TextClientError("invalid");
  return view.sections;
}
export function textEditorCopy(featureId: TextFeatureId, text: string, field?: string): string {
  const section = field === undefined ? null : textEditorSections(featureId, text).find((candidate) => candidate.field === field);
  if (section === undefined) throw new TextClientError("invalid");
  const copied = section === null ? textResultCopyText(featureId, text) : textSectionText(section);
  if (copied === null) throw new TextClientError("invalid");
  return copied;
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

const KEEPS_EDIT_FOR_RELOAD = {
  conflict: true,
  unknown: true,
  unauthorized: false,
  consent_required: false,
  forbidden: false,
  not_found: false,
  invalid: false,
  unavailable: false,
} as const satisfies Record<TextClientError["code"], boolean>;

export function editorKeepsEditForReload(code: TextClientError["code"]): boolean {
  return KEEPS_EDIT_FOR_RELOAD[code];
}

export function editorDiscardsDraft(code: TextClientError["code"]): boolean {
  return DISCARDS_DRAFT[code];
}
