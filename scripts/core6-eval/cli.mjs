import { mkdir, open, writeFile } from "node:fs/promises";
import path from "node:path";
import { applyScores, blindPacket, summarize, validateDataset } from "./harness.mjs";
import { evaluationPlan } from "./plan.mjs";

async function readJson(file) {
  const handle = await open(file, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 16 * 1024 * 1024) throw new Error("入力は16MiB以下のJSONファイルにしてください");
    const buffer = Buffer.alloc(Math.min(stat.size + 1, 16 * 1024 * 1024 + 1));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead > stat.size) throw new Error("読み取り中に入力が変更されました");
    try { return JSON.parse(buffer.subarray(0, bytesRead).toString("utf8")); }
    catch { throw new Error("JSONを解釈できません"); }
  } finally {
    await handle.close();
  }
}
async function save(directory, name, data) {
  await writeFile(path.join(directory, name), `${JSON.stringify(data, null, 2)}\n`, { flag: "wx", mode: 0o600 });
}
async function main(args) {
  const [command, ...rest] = args;
  if (command === "plan" && rest.length === 0) {
    console.log(JSON.stringify(evaluationPlan(), null, 2));
    return;
  }
  const isInspect = command === "inspect" && rest.length === 3 && rest[1] === "--out";
  const isScore = command === "score" && rest.length === 4 && rest[2] === "--out";
  if (!isInspect && !isScore) throw new Error("使用法: node scripts/core6-eval/cli.mjs plan | inspect <dataset.json> --out <新規dir> | score <dataset.json> <review.json> --out <新規dir>。実API実行コマンドはありません");
  const input = validateDataset(await readJson(rest[0]));
  const data = isScore ? applyScores(input, await readJson(rest[1])) : input;
  const packet = blindPacket(data);
  const summary = summarize(data);
  const directory = path.resolve(rest.at(-1));
  await mkdir(directory, { mode: 0o700 });
  await save(directory, "audit.json", data);
  await save(directory, "review.json", packet);
  await save(directory, "summary.json", summary);
  console.log(JSON.stringify({ status: "offline_complete", output_directory: directory, cases: data.cases.length,
    evaluation_status: summary.evaluation_status, actual_api_calls_by_harness: 0 }));
}
try { await main(process.argv.slice(2)); }
catch (error) {
  console.error(error instanceof Error ? error.message : "評価記録の処理に失敗しました");
  process.exitCode = 1;
}
