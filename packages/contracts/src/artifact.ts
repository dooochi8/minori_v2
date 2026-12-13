export type Artifact =
  | { readonly id: string; readonly organization_id: string; readonly kind: "text"; readonly content: string; readonly file_id: null }
  | { readonly id: string; readonly organization_id: string; readonly kind: "image"; readonly content: null; readonly file_id: string };
