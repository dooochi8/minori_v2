import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const configPath = path.join(root, ".oxlintrc.json");
const config = JSON.parse(await readFile(configPath, "utf8"));
const oxlint = path.join(root, "node_modules/.bin/oxlint");

function ruleKeys() {
  return [config.rules ?? {}, ...(config.overrides ?? []).map((override) => override.rules ?? {})].flatMap((rules) => Object.keys(rules));
}

async function lintFixture(t, source) {
  const directory = await mkdtemp(path.join(tmpdir(), "oxlint-config-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, "fixture.tsx");
  await writeFile(file, source);
  return spawnSync(oxlint, ["--deny-warnings", "-c", configPath, file], { encoding: "utf8" });
}

test("設定に書いたルールは、そのプラグインが plugins に入っている", () => {
  const plugins = new Set(config.plugins);
  const missing = [...new Set(ruleKeys().map((key) => key.split("/")[0]))].filter((plugin) => !plugins.has(plugin));
  assert.deepEqual(missing, [], `plugins に無いプラグインのルールは黙って無視される: ${missing.join(", ")}`);
});

test("条件の中で Hook を呼ぶコードは、実際の設定で lint が落ちる", async (t) => {
  const result = await lintFixture(t, [
    "import { useState } from \"react\";",
    "export function Conditional({ on }: { readonly on: boolean }) {",
    "  if (on) {",
    "    const [value] = useState(0);",
    "    return value;",
    "  }",
    "  return 0;",
    "}",
    "",
  ].join("\n"));
  assert.notEqual(result.status, 0, result.stdout);
  assert.match(result.stdout, /rules-of-hooks/u);
});

test("Hook を常に同じ順で呼ぶコードは通る", async (t) => {
  const result = await lintFixture(t, [
    "import { useState } from \"react\";",
    "export function Steady({ on }: { readonly on: boolean }) {",
    "  const [value] = useState(0);",
    "  return on ? value : 0;",
    "}",
    "",
  ].join("\n"));
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("react のルールを切る overrides は、名前を挙げたファイルだけに効く", () => {
  for (const override of config.overrides ?? []) {
    for (const file of override.files) {
      assert.doesNotMatch(file, /^\*\*|^apps\/client\/app\/\*\*/u, `${file} は範囲が広すぎる`);
    }
  }
});

test("アプリのファイルは react のルールを overrides で切らない", () => {
  const appOverrides = (config.overrides ?? []).flatMap((override) => override.files.filter((file) => file.startsWith("apps/")));
  assert.deepEqual(appOverrides, []);
});
