#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { assertLocalTarget } from "../apps/api/tests/helpers/fuzz-target.mjs";

const DEFAULT_RUNS = 200;

export function parseFuzzArguments(argv) {
  const { values } = parseArgs({
    args: argv,
    strict: true,
    options: {
      runs: { type: "string" },
      seed: { type: "string" },
      path: { type: "string" },
      target: { type: "string" },
      only: { type: "string" },
    },
  });
  const runs = values.runs === undefined ? DEFAULT_RUNS : Number(values.runs);
  if (!Number.isInteger(runs) || runs < 1) throw new Error(`--runs は1以上の整数にする: ${values.runs}`);
  const seed = values.seed === undefined ? undefined : Number(values.seed);
  if (seed !== undefined && !Number.isSafeInteger(seed)) throw new Error(`--seed は整数にする: ${values.seed}`);
  if (values.path !== undefined && !/^\d+(?::\d+)*$/u.test(values.path)) throw new Error(`--path は fast-check の反例のパス（例 12:0:3）にする: ${values.path}`);
  if (values.path !== undefined && (seed === undefined || values.only === undefined)) throw new Error("--path は --seed と --only を一緒に指定する");
  if (values.only !== undefined && !["reader", "http"].includes(values.only)) throw new Error(`--only は reader か http にする: ${values.only}`);
  if (values.only === "reader" && values.target !== undefined) throw new Error("--target は http だけに使う。--only reader と一緒に指定しない");
  const target = values.target === undefined ? null : assertLocalTarget(values.target).origin;
  return { runs, seed, path: values.path, target, only: values.only ?? null };
}

function report(label, result, options) {
  console.log(`${label}: ${result.ok ? "失敗なし" : "失敗"}（seed ${result.seed}、runs ${result.runs}）`);
  for (const { fingerprint, detail, issue } of result.known) console.log(`  既知: ${fingerprint}（${detail}、${issue}）`);
  if (result.ok) return;
  const replay = ["pnpm fuzz:api", `--only ${label}`, `--runs ${result.runs}`, `--seed ${result.seed}`, `--path ${result.path}`];
  if (options.target !== null) replay.push(`--target ${options.target}`);
  console.log(JSON.stringify({
    fingerprint: result.fingerprint,
    token: result.token,
    detail: result.detail,
    status: result.status,
    seed: result.seed,
    path: result.path,
    input: result.input,
    replay: replay.join(" "),
  }, null, 2));
}

async function main(argv) {
  let options;
  try {
    options = parseFuzzArguments(argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
  const { createFuzzFixture, loadApiKnownFailures, runApiFuzz } = await import("../apps/api/tests/helpers/api-fuzz.mjs");
  const { runBodyReaderFuzz } = await import("../apps/api/tests/helpers/body-reader-fuzz.mjs");
  const known = await loadApiKnownFailures();
  const disposers = [];
  const failed = [];
  try {
    if (options.only !== "http" && options.target === null) {
      const reader = await runBodyReaderFuzz({ runs: options.runs, seed: options.seed, path: options.path, known });
      report("reader", reader, options);
      if (!reader.ok) failed.push("reader");
    }
    if (options.only !== "reader") {
      let http;
      try {
        const fixture = await createFuzzFixture({ cleanup: (dispose) => disposers.push(dispose), target: options.target });
        http = await runApiFuzz({ fixture, runs: options.runs, seed: options.seed, path: options.path, known });
      } catch (error) {
        if (options.target === null) throw error;
        console.error(`fuzz:api の実行先 ${options.target} との通信に失敗した: ${error instanceof Error ? error.message : String(error)}`);
        return 2;
      }
      report("http", http, options);
      if (!http.ok) failed.push("http");
    }
  } finally {
    for (const dispose of disposers.reverse()) await dispose();
  }
  return failed.length === 0 ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
