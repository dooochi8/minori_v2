import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdir, open, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const [label, command, ...args] = process.argv.slice(2);
assert.match(label ?? "", /^[a-z0-9-]+$/u);
assert.ok(command);
const directory = fileURLToPath(new URL("./evidence/raw/", import.meta.url));
await mkdir(directory, { recursive: true });
const logPath = path.join(directory, `${label}.log`);
const receipt = {
  command: [command, ...args], cwd: process.cwd(), startedAt: new Date().toISOString(),
  head: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  node: process.version, logPath,
};
const file = await open(logPath, "wx");
const log = file.createWriteStream();
const logErrors = [];
log.on("error", (error) => logErrors.push(String(error)));
await writeFile(path.join(directory, `${label}.started.json`), JSON.stringify({ ...receipt, wrapperPid: process.pid }, null, 2), { flag: "wx" });
const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], env: process.env });
const completion = new Promise((resolve) => child.once("close", (...values) => resolve(values)));
child.stdout.pipe(log, { end: false });
child.stderr.pipe(log, { end: false });
let spawnError;
child.once("error", (error) => { spawnError = String(error); });
const [exitCode, signal] = await completion;
await new Promise((resolve) => log.end(resolve));
Object.assign(receipt, { finishedAt: new Date().toISOString(), exitCode, signal, spawnError, logErrors });
await writeFile(path.join(directory, `${label}.json`), JSON.stringify(receipt, null, 2), { flag: "wx" });
console.log(JSON.stringify(receipt));
process.exitCode = logErrors.length ? 1 : exitCode ?? 1;
