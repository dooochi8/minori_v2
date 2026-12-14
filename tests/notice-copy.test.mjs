import assert from "node:assert/strict";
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

test("通知コンポーネントは apps/client/app の *-notice.tsx で、試験と型の生成物は含めない", () => {
  assert.equal(isNoticeComponent("apps/client/app/image-generation/availability-notice.tsx"), true);
  assert.equal(isNoticeComponent("apps/client/app/mail-compose/generation-notice.tsx"), true);
  assert.equal(isNoticeComponent("apps/client/app/shared-form/leave-save-notice.ts"), false);
  assert.equal(isNoticeComponent("apps/client/app/mail-compose/components.tsx"), false);
  assert.equal(isNoticeComponent("apps/api/src/x-notice.tsx"), false);
  assert.equal(isNoticeComponent("apps/client/app/x-notice.test.tsx"), false);
});

test("リポジトリの通知コンポーネントは、どれも文言を状態ごとの表から出している", () => {
  const files = noticeComponentFiles(root);
  assert.deepEqual(files.map(({ path }) => path), [
    "apps/client/app/image-generation/availability-notice.tsx",
    "apps/client/app/mail-compose/generation-notice.tsx",
  ]);
  for (const { path, source } of files) {
    assert.deepEqual(findNoticeCopyViolations(source, path), [],
      `${path} に日本語の文言を直書きしない。状態の種類ごとの表（Record<Kind, Copy> を satisfies で確かめる）か、すべての種類を switch で返す関数に置き、そこから読む`);
  }
});
