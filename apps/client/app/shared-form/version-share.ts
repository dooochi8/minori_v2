export type DraftVisibility = "organization" | "managers";

export interface FormVersion {
  readonly id: number;
  readonly text: string;
}

export interface FormDocument {
  readonly originals: readonly string[];
  readonly current: string;
  readonly currentSource: "generated" | "edited" | "restored";
  readonly revision: number;
  readonly versions: readonly FormVersion[];
  readonly nextVersionId: number;
}

export interface ShareSnapshot {
  readonly text: string;
  readonly visibility: DraftVisibility;
  readonly draftRevision: number;
}

export type ShareResult =
  | { readonly status: 201; readonly snapshot: ShareSnapshot; readonly document: FormDocument }
  | { readonly status: 409; readonly document: FormDocument };

const maxVersions = 20;

export function beginFormDocument(original: string): FormDocument {
  return {
    originals: [original],
    current: original,
    currentSource: "generated",
    revision: 1,
    versions: [],
    nextVersionId: 1,
  };
}

export function autosaveFormDocument(document: FormDocument, text: string): FormDocument {
  if (text === document.current) return document;
  return { ...document, current: text, currentSource: "edited", revision: document.revision + 1 };
}

export function saveFormVersion(document: FormDocument): FormDocument {
  const versions = [...document.versions, { id: document.nextVersionId, text: document.current }];
  return {
    ...document,
    versions: versions.length > maxVersions ? versions.slice(versions.length - maxVersions) : versions,
    nextVersionId: document.nextVersionId + 1,
  };
}

export function restoreFormVersion(document: FormDocument, id: number): FormDocument {
  const version = document.versions.find((item) => item.id === id);
  if (version === undefined) return document;
  return {
    ...document,
    current: version.text,
    currentSource: "restored",
    revision: document.revision + (version.text === document.current ? 0 : 1),
  };
}

export function regenerateFormDocument(document: FormDocument, nextOriginal: string): FormDocument {
  const originals = [...document.originals, nextOriginal];
  if (document.currentSource !== "generated") return { ...document, originals };
  if (document.current === nextOriginal) return { ...document, originals };
  return { ...document, originals, current: nextOriginal, revision: document.revision + 1 };
}

export function shareFormDocument(
  document: FormDocument,
  expectedRevision: number,
  visibility: DraftVisibility,
): ShareResult {
  if (expectedRevision !== document.revision) return { status: 409, document };
  return {
    status: 201,
    document,
    snapshot: { text: document.current, visibility, draftRevision: document.revision },
  };
}

export function textToCopy(document: FormDocument): string {
  return document.current;
}
