import { decodeTextDraftFields, isTextFeatureId, TEXT_FIELD_LABELS, type ExportFormat, type TextFeatureId, type TextShareVisibility } from "@minori/contracts";

export interface ExportedRun {
  readonly id: string;
  readonly feature_id: string;
  readonly status: string;
  readonly created_at: string;
  readonly result_text: string | null;
  readonly image_artifact_id: string | null;
}

export interface ExportedDraft {
  readonly id: string;
  readonly artifact_id: string;
  readonly feature_id: TextFeatureId;
  readonly revision: number;
  readonly text: string;
  readonly updated_at: string;
}

export interface ExportedOwnShare {
  readonly id: string;
  readonly feature_id: TextFeatureId;
  readonly visibility: TextShareVisibility;
  readonly text: string;
  readonly created_at: string;
}

export interface ExportedMember {
  readonly name: string;
  readonly email: string;
  readonly role: "owner" | "admin" | "member";
  readonly status: "active" | "suspended";
}

export type ExportedAuthor =
  | Readonly<{ kind: "active"; name: string }>
  | Readonly<{ kind: "left" | "deleted"; name: null }>;

export interface ExportedInvitation {
  readonly email: string;
  readonly role: string;
  readonly expires_at: string;
}

export interface ExportedOrganizationShare {
  readonly id: string;
  readonly feature_id: TextFeatureId;
  readonly visibility: TextShareVisibility;
  readonly text: string;
  readonly created_at: string;
  readonly retention_expires_at: string;
  readonly author: ExportedAuthor;
}

export interface OwnHistoryExport {
  readonly scope: "own_history";
  readonly organization_id: string;
  readonly generated_at: string;
  readonly runs: readonly ExportedRun[];
  readonly drafts: readonly ExportedDraft[];
  readonly shares: readonly ExportedOwnShare[];
}

export interface OrganizationManagementExport {
  readonly scope: "organization_management";
  readonly organization_id: string;
  readonly generated_at: string;
  readonly organization: Readonly<{ id: string; name: string }>;
  readonly retention: Readonly<{ conversation_days: number }>;
  readonly members: readonly ExportedMember[];
  readonly invitations: readonly ExportedInvitation[];
  readonly shared_artifacts: readonly ExportedOrganizationShare[];
}

export type ExportDocument = OwnHistoryExport | OrganizationManagementExport;

export interface ExportFile {
  readonly contentType: string;
  readonly filename: string;
  readonly body: string;
}

function fenced(value: string): string {
  let longestRun = 2;
  for (const match of value.matchAll(/`+/gu)) longestRun = Math.max(longestRun, match[0].length);
  const fence = "`".repeat(longestRun + 1);
  return `${fence}text\n${value}\n${fence}`;
}

function labelOf(featureId: string, field: string): string {
  if (!isTextFeatureId(featureId)) return field;
  const labels: Readonly<Record<string, string>> = TEXT_FIELD_LABELS[featureId];
  return labels[field] ?? field;
}

function textBlock(featureId: string, value: string): string[] {
  const fields = isTextFeatureId(featureId) ? decodeTextDraftFields(featureId, value) : null;
  if (fields === null) return ["", fenced(value)];
  return Object.entries(fields).flatMap(([field, content]) => ["", `#### ${inline(labelOf(featureId, field))}`, "", fenced(content)]);
}

function inline(value: string): string {
  return value.replace(/[\r\n]+/gu, " ").replace(/([\\`*_[\]<>#|])/gu, "\\$1");
}

function ownHistoryMarkdown(document: OwnHistoryExport): string {
  const lines = [
    "# minori 書き出し：本人の履歴",
    "",
    `- 園ID: ${inline(document.organization_id)}`,
    `- 作成日時 (UTC): ${document.generated_at}`,
    "",
    `## AI の実行（${document.runs.length}件）`,
  ];
  for (const run of document.runs) {
    lines.push("", `### ${inline(run.feature_id)}・${run.created_at}`, "", `- 実行ID: ${inline(run.id)}`, `- 状態: ${inline(run.status)}`);
    if (run.image_artifact_id !== null) lines.push(`- 画像ID: ${inline(run.image_artifact_id)}（画像そのものは含みません）`);
    if (run.result_text !== null) lines.push(...textBlock(run.feature_id, run.result_text));
  }
  lines.push("", `## 下書き（${document.drafts.length}件）`);
  for (const draft of document.drafts) {
    lines.push("", `### ${inline(draft.feature_id)}・${draft.updated_at}`, "", `- 下書きID: ${inline(draft.id)}`, `- 版: ${draft.revision}`, ...textBlock(draft.feature_id, draft.text));
  }
  lines.push("", `## 自分が共有した内容（${document.shares.length}件）`);
  for (const share of document.shares) {
    lines.push("", `### ${inline(share.feature_id)}・${share.created_at}`, "", `- 共有ID: ${inline(share.id)}`, `- 公開範囲: ${inline(share.visibility)}`, ...textBlock(share.feature_id, share.text));
  }
  return `${lines.join("\n")}\n`;
}

function authorLabel(author: ExportedAuthor): string {
  switch (author.kind) {
    case "active": return inline(author.name);
    case "left": return "退園したメンバー";
    case "deleted": return "削除されたアカウント";
  }
}

function organizationManagementMarkdown(document: OrganizationManagementExport): string {
  const { retention } = document;
  const lines = [
    "# minori 書き出し：園の管理データ",
    "",
    `- 園: ${inline(document.organization.name)}（${inline(document.organization.id)}）`,
    `- 作成日時 (UTC): ${document.generated_at}`,
    `- 会話の保持期間: ${retention.conversation_days}日`,
  ];
  lines.push("", `## メンバー（${document.members.length}人）`, "");
  for (const member of document.members) {
    lines.push(`- ${inline(member.name)} <${inline(member.email)}>・${inline(member.role)}・${inline(member.status)}`);
  }
  lines.push("", `## 受け入れ待ちの招待（${document.invitations.length}件）`, "");
  for (const invitation of document.invitations) {
    lines.push(`- ${inline(invitation.email)}・${inline(invitation.role)}・期限 ${invitation.expires_at}`);
  }
  lines.push("", `## 共有された内容（${document.shared_artifacts.length}件）`);
  for (const share of document.shared_artifacts) {
    const author = authorLabel(share.author);
    lines.push("", `### ${inline(share.feature_id)}・${share.created_at}`, "", `- 共有ID: ${inline(share.id)}`, `- 作成者: ${author}`, `- 公開範囲: ${inline(share.visibility)}`, `- 保持期限: ${share.retention_expires_at}`, ...textBlock(share.feature_id, share.text));
  }
  return `${lines.join("\n")}\n`;
}

function filename(document: ExportDocument, format: ExportFormat): string {
  const stamp = document.generated_at.replace(/[-:]/gu, "").replace(/\.\d{3}Z$/u, "Z");
  const name = document.scope === "own_history" ? "minori-history" : "minori-organization";
  return `${name}-${stamp}.${format === "json" ? "json" : "md"}`;
}

export function renderExportDocument(document: ExportDocument, format: ExportFormat): ExportFile {
  if (format === "json") {
    return { contentType: "application/json; charset=utf-8", filename: filename(document, format), body: `${JSON.stringify(document, null, 2)}\n` };
  }
  return {
    contentType: "text/markdown; charset=utf-8",
    filename: filename(document, format),
    body: document.scope === "own_history" ? ownHistoryMarkdown(document) : organizationManagementMarkdown(document),
  };
}
