import { decodeTextDraft, decodeTextDraftFields, TEXT_FIELDS, type TextDraftByFeature, type TextFeatureId, type TextDocument } from "@minori/contracts";
import { TextClientError, type TextClient } from "../text-generation/client.js";

export type TextField<F extends TextFeatureId = TextFeatureId> = (typeof TEXT_FIELDS)[F][number];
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
export type TextEditorState<F extends TextFeatureId = TextFeatureId> =
  | { readonly kind: "loading" | "unavailable"; readonly target: TextEditorTarget<F> }
  | { readonly kind: "ready"; readonly target: TextEditorTarget<F>; readonly draftId: string; readonly revision: number; readonly value: Readonly<TextDraftByFeature[F]>; readonly dirty: boolean; readonly operation: TextEditorOperation | null };

export type TextEditorReady<F extends TextFeatureId = TextFeatureId> = Extract<TextEditorState<F>, { kind: "ready" }>;

export function createTextEditorTarget<F extends TextFeatureId>(client: TextClient<F>, artifactId: string): TextEditorTarget<F> {
  return Object.freeze({ client, artifactId, activation: Symbol("text-editor") });
}
export function textEditorSeed<F extends TextFeatureId>(target: TextEditorTarget<F>, seed?: TextEditorSeed<F>): string | undefined {
  if (seed === undefined || seed.target !== target) return undefined;
  const text = JSON.stringify(seed.value);
  if (decodeTextDraft(target.client.scope.featureId, text) === null) throw new TextClientError("invalid");
  return text;
}
export function textEditorState<F extends TextFeatureId>(target: TextEditorTarget<F>, document: TextDocument, text: string, operation: TextEditorOperation | null = null): TextEditorReady<F> {
  const scope = target.client.scope;
  if (document.artifact_id !== target.artifactId || document.organization_id !== scope.organizationId || document.user_id !== scope.userId || document.feature_id !== scope.featureId) throw new TextClientError("invalid");
  const value = decodeTextDraft(scope.featureId, text);
  const valueFields = decodeTextDraftFields(scope.featureId, text);
  const savedFields = decodeTextDraftFields(scope.featureId, document.text);
  if (value === null || valueFields === null || savedFields === null) throw new TextClientError("invalid");
  const dirty = TEXT_FIELDS[scope.featureId].some(field => valueFields[field] !== savedFields[field]);
  return { kind: "ready", target, draftId: document.id, revision: document.revision, value: Object.freeze(value), dirty, operation };
}
export function textEditorCopy<F extends TextFeatureId>(featureId: F, text: string, field?: TextField<F>): string {
  const value = decodeTextDraftFields(featureId, text);
  if (value === null || (field !== undefined && !(TEXT_FIELDS[featureId] as readonly string[]).includes(field))) throw new TextClientError("invalid");
  const fields: readonly string[] = field === undefined ? TEXT_FIELDS[featureId] : [field];
  return fields.map(key => value[key]).join("\n\n");
}
