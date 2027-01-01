import {
  CORE6_FEATURES,
  isTextFieldFeatureId,
  ROLE_LABELS,
  SHARE_VISIBILITY_LABELS,
  TEXT_FIXED_SECTIONS,
  textResultView,
  textSectionText,
  type AiRunFeatureId,
  type ExportFormat,
  type TextResultSection,
  type TextShareAuthorKind,
  type TextShareVisibility,
} from "@minori/contracts";

import type { TenantRole } from "../tenancy/policy.js";

export interface ExportedRun {
  readonly id: string;
  readonly feature_id: AiRunFeatureId;
  readonly created_at: string;
  readonly result_text: string | null;
  readonly image_artifact_id: string | null;
}

export interface ExportedDraft {
  readonly id: string;
  readonly artifact_id: string;
  readonly feature_id: AiRunFeatureId;
  readonly revision: number;
  readonly text: string;
  readonly updated_at: string;
}

export interface ExportedOwnShare {
  readonly id: string;
  readonly feature_id: AiRunFeatureId;
  readonly visibility: TextShareVisibility;
  readonly text: string;
  readonly created_at: string;
}

type MembershipStatus = "active" | "suspended";

export interface ExportedMember {
  readonly name: string;
  readonly email: string;
  readonly role: TenantRole;
  readonly status: MembershipStatus;
}

export type ExportedAuthor =
  | Readonly<{ kind: Extract<TextShareAuthorKind, "active">; name: string }>
  | Readonly<{ kind: Exclude<TextShareAuthorKind, "active">; name: null }>;

export interface ExportedInvitation {
  readonly email: string;
  readonly role: Exclude<TenantRole, "owner">;
  readonly expires_at: string;
}

export interface ExportedOrganizationShare {
  readonly id: string;
  readonly feature_id: AiRunFeatureId;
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

const MEMBERSHIP_STATUS_LABELS: Readonly<Record<MembershipStatus, string>> = { active: "在籍中", suspended: "所属停止中" };

function featureName(featureId: AiRunFeatureId): string {
  return CORE6_FEATURES.find((feature) => feature.id === featureId)?.name ?? featureId;
}

const JST = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function jst(iso: string): string {
  const parts = Object.fromEntries(JST.formatToParts(new Date(iso)).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

function fenced(value: string): string {
  let longestRun = 2;
  for (const match of value.matchAll(/`+/gu)) longestRun = Math.max(longestRun, match[0].length);
  const fence = "`".repeat(longestRun + 1);
  return `${fence}text\n${value}\n${fence}`;
}

function inline(value: string): string {
  return value
    .replace(/[\r\n]+/gu, " ")
    .replace(/([\\`*_[\]<>#|!()~&])/gu, "\\$1")
    .replace(/:\/\//gu, ":\\/\\/")
    .replace(/(www)\./giu, "$1\\.")
    .replace(/@/gu, "\\@");
}

function fixedSection(featureId: AiRunFeatureId): TextResultSection | null {
  return isTextFieldFeatureId(featureId) ? TEXT_FIXED_SECTIONS[featureId] : null;
}

function sectionBlock(section: TextResultSection): string[] {
  return ["", `#### ${inline(section.label)}`, "", fenced(textSectionText(section))];
}

function textBlock(featureId: AiRunFeatureId, value: string): string[] {
  const view = textResultView(featureId, value);
  if (view.kind !== "unreadable") return view.sections.flatMap(sectionBlock);
  const fixed = fixedSection(featureId);
  return ["", fenced(value), ...(fixed === null ? [] : sectionBlock(fixed))];
}

function heading(featureId: AiRunFeatureId, at: string): string {
  return `### ${featureName(featureId)}・${jst(at)}`;
}

function ownHistoryMarkdown(document: OwnHistoryExport): string {
  const lines = [
    "# minori 書き出し：本人の履歴",
    "",
    `- 園ID: ${inline(document.organization_id)}`,
    `- 作成日時: ${jst(document.generated_at)}`,
    "- 時刻はすべて日本時間です。",
    "",
    `## AI の実行（${document.runs.length}件）`,
  ];
  for (const run of document.runs) {
    lines.push("", heading(run.feature_id, run.created_at), "", `- 実行ID: ${inline(run.id)}`);
    if (run.image_artifact_id !== null) lines.push(`- 画像ID: ${inline(run.image_artifact_id)}（画像そのものは含みません）`);
    if (run.result_text !== null) lines.push(...textBlock(run.feature_id, run.result_text));
  }
  lines.push("", `## 下書き（${document.drafts.length}件）`);
  for (const draft of document.drafts) {
    lines.push("", heading(draft.feature_id, draft.updated_at), "", `- 下書きID: ${inline(draft.id)}`, `- 版: ${draft.revision}`, ...textBlock(draft.feature_id, draft.text));
  }
  lines.push("", `## 自分が共有した内容（${document.shares.length}件）`);
  for (const share of document.shares) {
    lines.push("", heading(share.feature_id, share.created_at), "", `- 共有ID: ${inline(share.id)}`, `- 公開範囲: ${SHARE_VISIBILITY_LABELS[share.visibility]}`, ...textBlock(share.feature_id, share.text));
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
    `- 作成日時: ${jst(document.generated_at)}`,
    "- 時刻はすべて日本時間です。",
    `- 会話の保持期間: ${retention.conversation_days}日`,
  ];
  lines.push("", `## メンバー（${document.members.length}人）`, "");
  for (const member of document.members) {
    lines.push(`- ${inline(member.name)}（メール: ${inline(member.email)}）・${ROLE_LABELS[member.role]}・${MEMBERSHIP_STATUS_LABELS[member.status]}`);
  }
  lines.push("", `## 受け入れ待ちの招待（${document.invitations.length}件）`, "");
  for (const invitation of document.invitations) {
    lines.push(`- ${inline(invitation.email)}・${ROLE_LABELS[invitation.role]}・期限 ${jst(invitation.expires_at)}`);
  }
  lines.push("", `## 共有された内容（${document.shared_artifacts.length}件）`);
  for (const share of document.shared_artifacts) {
    lines.push(
      "",
      heading(share.feature_id, share.created_at),
      "",
      `- 共有ID: ${inline(share.id)}`,
      `- 作成者: ${authorLabel(share.author)}`,
      `- 公開範囲: ${SHARE_VISIBILITY_LABELS[share.visibility]}`,
      `- 保持期限: ${jst(share.retention_expires_at)}`,
      ...textBlock(share.feature_id, share.text),
    );
  }
  return `${lines.join("\n")}\n`;
}

function filename(document: ExportDocument, format: ExportFormat): string {
  const stamp = document.generated_at.replace(/[-:]/gu, "").replace(/\.\d{3}Z$/u, "Z");
  const name = document.scope === "own_history" ? "minori-history" : "minori-organization";
  return `${name}-${stamp}.${format === "json" ? "json" : "md"}`;
}

function addFixedSection<Item extends { readonly feature_id: AiRunFeatureId }>(item: Item): Item | (Item & { readonly fixed_section: TextResultSection }) {
  const section = fixedSection(item.feature_id);
  return section === null ? item : { ...item, fixed_section: section };
}

function withFixedSections(document: ExportDocument) {
  return document.scope === "own_history"
    ? { ...document, runs: document.runs.map(addFixedSection), drafts: document.drafts.map(addFixedSection), shares: document.shares.map(addFixedSection) }
    : { ...document, shared_artifacts: document.shared_artifacts.map(addFixedSection) };
}

export function renderExportDocument(document: ExportDocument, format: ExportFormat): ExportFile {
  if (format === "json") {
    return { contentType: "application/json; charset=utf-8", filename: filename(document, format), body: `${JSON.stringify(withFixedSections(document), null, 2)}\n` };
  }
  return {
    contentType: "text/markdown; charset=utf-8",
    filename: filename(document, format),
    body: document.scope === "own_history" ? ownHistoryMarkdown(document) : organizationManagementMarkdown(document),
  };
}
