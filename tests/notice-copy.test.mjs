import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { findNoticeCopyViolations, isNoticeComponent, noticeComponentFiles } from "../scripts/notice-copy-check.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

test("通知コンポーネントに日本語を直書きすると、文字列・JSXの本文・属性・テンプレートのどれでも止める", () => {
  const source = [
    'export function Notice({ name }: { name: string }) {',
    '  const title = "確認できません";',
    '  return <p aria-label="お知らせ" title={`${name}は準備中です`}><strong>{title}</strong>入力は残っています。</p>;',
    '}',
  ].join("\n");
  assert.deepEqual(findNoticeCopyViolations(source, "x-notice.tsx").map(({ line, text }) => ({ line, text })), [
    { line: 2, text: "確認できません" },
    { line: 3, text: "お知らせ" },
    { line: 3, text: "は準備中です" },
    { line: 3, text: "入力は残っています。" },
  ]);
});

test("文字参照・正規表現・長音記号だけの直書きも止め、型の中の文字列は文言として数えない", () => {
  const source = [
    'type Kind = "エラー";',
    'const pattern = /確認/u;',
    'export const Notice = () => <p title="&#x78BA;&#35469;">&#x78BA;&#35469;{"ー"}</p>;',
  ].join("\n");
  assert.deepEqual(findNoticeCopyViolations(source, "x-notice.tsx").map(({ line, text }) => ({ line, text })), [
    { line: 2, text: "/確認/u" },
    { line: 3, text: "確認" },
    { line: 3, text: "確認" },
    { line: 3, text: "ー" },
  ]);
});

test("文言を状態ごとの表から出す通知コンポーネントは通す", () => {
  const source = [
    'import { noticeCopy } from "./copy";',
    'export function Notice({ kind }: { kind: "error" | "retrying" }) {',
    '  const copy = noticeCopy[kind];',
    '  return <p className="notice" role="status" title={`${copy.title}…`}><strong>{copy.title}</strong>{copy.message}</p>;',
    '}',
  ].join("\n");
  assert.deepEqual(findNoticeCopyViolations(source, "x-notice.tsx"), []);
});

test("通知コンポーネントが値を読む相対 import は copy モジュールだけにし、型と CSS は許す", () => {
  const source = [
    'import { Fragment, type Ref } from "react";',
    'import type { Kind } from "./model";',
    'import { type Other, type More } from "../shared/model";',
    'import { noticeCopy } from "../feature/copy";',
    'import "./styles.css";',
    'import { RETRY_MESSAGE } from "./model";',
    'import * as labels from "./labels";',
  ].join("\n");
  assert.deepEqual(findNoticeCopyViolations(source, "x-notice.tsx").map(({ line, text }) => ({ line, text })), [
    { line: 6, text: "./model" },
    { line: 7, text: "./labels" },
  ]);
});

test("通知コンポーネントは apps/client/app の *-notice.tsx で、試験と型の生成物は含めない", () => {
  assert.equal(isNoticeComponent("apps/client/app/image-generation/availability-notice.tsx"), true);
  assert.equal(isNoticeComponent("apps/client/app/mail-compose/generation-notice.tsx"), true);
  assert.equal(isNoticeComponent("apps/client/app/shared-form/leave-save-notice.ts"), false);
  assert.equal(isNoticeComponent("apps/client/app/mail-compose/components.tsx"), false);
  assert.equal(isNoticeComponent("apps/api/src/x-notice.tsx"), false);
  assert.equal(isNoticeComponent("apps/client/app/x-notice.test.tsx"), false);
});

test("apps/client/app に置いた *-notice.tsx は、置き場所によらず検査の対象に入る", () => {
  const temporary = mkdtempSync(path.join(tmpdir(), "notice-copy-"));
  try {
    mkdirSync(path.join(temporary, "apps/client/app/feature/nested"), { recursive: true });
    mkdirSync(path.join(temporary, "apps/client/app/node_modules"), { recursive: true });
    writeFileSync(path.join(temporary, "apps/client/app/feature/nested/quota-notice.tsx"), "export const Notice = () => <p>利用枠を超えています。</p>;\n");
    writeFileSync(path.join(temporary, "apps/client/app/feature/components.tsx"), "export const Form = () => <p>入力</p>;\n");
    writeFileSync(path.join(temporary, "apps/client/app/node_modules/vendor-notice.tsx"), "export const V = () => <p>外部</p>;\n");
    const files = noticeComponentFiles(temporary);
    assert.deepEqual(files.map(({ path: file }) => file), ["apps/client/app/feature/nested/quota-notice.tsx"]);
    assert.deepEqual(findNoticeCopyViolations(files[0].source, files[0].path).map(({ text }) => text), ["利用枠を超えています。"]);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});

test("リポジトリの通知コンポーネントは、どれも文言を状態ごとの表から出している", () => {
  const files = noticeComponentFiles(root);
  for (const known of ["apps/client/app/image-generation/availability-notice.tsx", "apps/client/app/mail-compose/generation-notice.tsx"]) {
    assert.ok(files.some(({ path: file }) => file === known), known);
  }
  for (const { path: file, source } of files) {
    assert.deepEqual(findNoticeCopyViolations(source, file), [],
      `${file} に日本語の文言を直書きしない。文言は同じ機能の copy.ts に、状態の種類ごとの表（Record<Kind, Copy> を satisfies で確かめる）か、すべての種類を switch で返す関数として置き、そこから読む`);
  }
});
