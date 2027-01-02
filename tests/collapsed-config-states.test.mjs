import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { collapsedConfigStates, explainCollapsedConfigState } from "../scripts/collapsed-config-states.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

const SAMPLES = {
  aiRuntimeBeforeFix: `export function readRuntime(bindings: CloudflareBindings): { readonly published: string } | undefined {
  if (bindings.APP_ENV === undefined) return undefined;
  return bindings.APP_ENV === "development" ? { published: bindings.APP_ENV } : undefined;
}`,
  sameMeaning: `interface Extra { readonly EXTRA?: string }
export const arrow = (env: Pick<CloudflareBindings, "AUTH_EMAIL_FROM">) => env.AUTH_EMAIL_FROM || null;
export const intersected = function (env: CloudflareBindings & Extra) { return env.EXTRA === "on" ? env.EXTRA : undefined; };
export class Settings {
  read(env: CloudflareBindings, name: string): string | null { return name === "from" ? env.AUTH_EMAIL_FROM ?? null : null; }
}
export const table = { from: (env: Cloudflare.Env, enabled: boolean) => (enabled ? env.AUTH_TRUSTED_ORIGIN : undefined) };
export function uploads(env: { readonly [K in "FILE_UPLOAD_FEATURES"]?: CloudflareBindings[K] } & Pick<CloudflareBindings, "FILE_UPLOAD_BUCKET_NAME">): string | void { if (env.FILE_UPLOAD_FEATURES) return env.FILE_UPLOAD_FEATURES; }`,
  separated: `type Config = { readonly kind: "unconfigured" } | { readonly kind: "invalid" } | { readonly kind: "configured"; readonly from: string };
export function parse(env: CloudflareBindings): Config {
  const from: string | undefined = env.AUTH_EMAIL_FROM;
  if (from === undefined) return { kind: "unconfigured" };
  return from.includes("@") ? { kind: "configured", from } : { kind: "invalid" };
}
export function warn(env: CloudflareBindings): void { console.warn(env.APP_ENV); }
export async function row(env: CloudflareBindings): Promise<object | null> { return env.DB.prepare("SELECT 1").first(); }
export const value = (text: string | undefined) => (text === "on" ? text : undefined);
export const found = (rows: readonly string[]) => rows.at(0);`,
};

const sampleFile = (name) => `apps/api/src/zz-${name}.ts`;
const virtualFiles = new Map(Object.entries(SAMPLES).map(([name, source]) => [path.join(root, sampleFile(name)), `${source}\n`]));
const checked = collapsedConfigStates({ root, virtualFiles });

function sampleLabels(name) {
  assert.ok(checked.files.includes(sampleFile(name)), `${name} の見本を読めていない`);
  return checked.findings.filter(({ file }) => file === sampleFile(name)).map(({ line, name: reader, results }) => [line, reader, ...results].join(":"));
}

test("apps/api は Worker の env の未設定と不正を、undefined・null の1つに潰さない（collapsed-config-states）", () => {
  for (const reader of ["parseAiWorkerConfig", "parseResendConfig", "connectR2FileUploads"]) {
    assert.ok(checked.environmentReaders.includes(reader), `${reader} を env を読む関数として見つけられていない`);
  }
  assert.deepEqual(checked.findings.filter(({ file }) => !file.startsWith("apps/api/src/zz-")).map(explainCollapsedConfigState), []);
});

test("HIRANO-672 の修正前の形（AI の env の未設定と不正を undefined 1つにした）を止める", () => {
  assert.deepEqual(sampleLabels("aiRuntimeBeforeFix"), ["1:readRuntime:undefined"]);
});

test("同じ意味の別の書き方（アロー関数・関数式・メソッド・表の中の関数、Pick・交差型・Cloudflare.Env、null・void）も止める", () => {
  assert.deepEqual(sampleLabels("sameMeaning"), ["2:arrow:null", "3:intersected:undefined", "5:read:null", "7:from:undefined", "8:uploads:void"]);
});

test("3つの状態を返す関数・何も返さない関数・DB を読む非同期の関数・env を受けない関数は通す", () => {
  assert.deepEqual(sampleLabels("separated"), []);
});

test("説明は関数の名前と直し方を示す", () => {
  const message = explainCollapsedConfigState(checked.findings.find(({ file }) => file === sampleFile("aiRuntimeBeforeFix")));
  assert.match(message, /^apps\/api\/src\/zz-aiRuntimeBeforeFix\.ts:1 readRuntime が Worker の env を読んで undefined を返しうる/u);
  assert.match(message, /kind: "unconfigured"/u);
});
