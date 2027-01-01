import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import ts from "typescript";

import { comparedFlags, isCli, isPythonCli, localImports, mentionedFlags, stringOptions } from "../scripts/cli-arguments.mjs";
import { manifestFile, manifestProblems, reachable, readerModule } from "../scripts/cli-inputs-manifest.mjs";
import { isEmptyValue, silentFallbacks } from "../scripts/silent-fallback-rules.mjs";
import { USAGE_EXIT, check, explainSilentFallback, repositoryRoot, run, summary } from "../scripts/silent-none-fallback.mjs";

const IMPORTS = [
  'import { access, existsSync, lstatSync, open, readFile, readFileSync, readdirSync, statSync } from "node:fs";',
  'import { optionalInput, readInput, requireInput } from "./cli-input.mjs"; ',
].join(" ");
const findingsOf = (source) => silentFallbacks("scripts/example.mjs", IMPORTS + source).map(({ how, line, fallback }) => [how, line, fallback]);
const fallbacksOf = (source) => findingsOf(source).map(([, line, fallback]) => [line, fallback]);

test("読み取りの失敗を空の値・false・0・何もしないに置き換える catch を、書き方を変えても見つける", () => {
  const bad = {
    catch: [
      ['import { readFile } from "node:fs/promises";\nconst rows = await readFile(file, "utf8").catch(() => []);', [[2, "[]"]]],
      ['const rows = await readFile(file).catch(() => ([]));', [[1, "([])"]]],
      ['const rows = await readFile(file).catch(function () { return null; });', [[1, "null"]]],
      ['import fs from "node:fs"; const rows = await fs.promises.readFile(file).then(JSON.parse, () => null);', [[1, "null"]]],
      ['await readFile(file).catch(() => {});', [[1, "何も返さず続ける"]]],
      ['function load() {\n  try {\n    return JSON.parse(readFileSync(file, "utf8"));\n  } catch {\n    return "";\n  }\n}', [[4, '""']]],
      ['function load() {\n  try {\n    return readFileSync(file, "utf8");\n  } catch (error) {\n    return;\n  }\n}', [[4, "return;"]]],
      ['let found = true;\ntry {\n  await access(file);\n} catch {\n  found = false;\n}', [[4, "found = false"]]],
      ['try {\n  statSync(file);\n} catch {}', [[3, "何も返さず続ける"]]],
      ['try {\n  readdirSync(dir);\n} catch (error) {\n  console.warn(error.message);\n}', [[3, "何も返さず続ける"]]],
      ['import { readFile as load } from "node:fs/promises";\nconst text = await load(file).catch(() => "null");', [[2, '"null"']]],
      ['async function rows(file) {\n  return JSON.parse(await readFile(file, "utf8"));\n}\nconst all = await rows(file).catch(() => new Map());', [[4, "new Map()"]]],
      ['const helper = (file) => lstatSync(file);\nfunction exists(file) {\n  try {\n    return helper(file).isFile();\n  } catch {\n    return false;\n  }\n}', [[5, "false"]]],
      ['function outer(file) {\n  return middle(file);\n}\nfunction middle(file) {\n  return lstatSync(file);\n}\nconst kind = (() => {\n  try {\n    return outer(file).isFile();\n  } catch {\n    return null;\n  }\n})();', [[10, "null"]]],
      ['try {\n  await Promise.all(files.map((file) => readFile(file)));\n} catch {\n  return void 0;\n}', [[3, "void 0"]]],
      ['try {\n  data = readFileSync(file);\n} catch {\n  if (strict) throw new Error("x");\n  return {};\n}', [[3, "{}"]]],
      ['import * as fs from "node:fs"; const read = fs.readFileSync;\ntry {\n  read(file);\n} catch {\n  return [];\n}', [[4, "[]"]]],
      ['import fs from "fs"; const { readFile: load } = fs.promises;\nconst text = await load(file).catch(() => null);', [[2, "null"]]],
      ['const pending = readFile(file, "utf8");\nconst text = await pending.catch(() => "");', [[2, '""']]],
      ['const NONE = Object.freeze([]);\nconst rows = await readFile(file).catch(() => NONE);', [[2, "NONE"]]],
      ['try {\n  return readFileSync(file).length;\n} catch {\n  return 0;\n}', [[3, "0"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  return strict ? fail(error) : [];\n}', [[3, "strict ? fail(error) : []"]]],
      ['const rows = await readFile(file).catch(() => Array.of());', [[1, "Array.of()"]]],
      ['function none() {\n  return null;\n}\nconst rows = await readFile(file).catch(none);', [[4, "null"]]],
      ['try {\n  return await requireInput("--spec", file, { kind: "json" });\n} catch {\n  return [];\n}', [[3, "[]"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  if (error.code === "ENOENT") return null;\n}', [[3, "何も返さず続ける"]]],
      ['try {\n  readFileSync(file);\n} catch {\n  process.exitCode = 0;\n}', [[3, "何も返さず続ける"]]],
      ['const text = readFileSync(file, "utf8");\ntry {\n  return JSON.parse(text);\n} catch {\n  return [];\n}', [[4, "[]"]]],
      ['const pending = readFile(file);\ntry {\n  await pending;\n} catch {\n  return [];\n}', [[4, "[]"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  if (error.code !== "ENOENT") return [];\n  throw error;\n}', [[3, "[]"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  if (error.code === "ENOENT" || error.code === "EACCES") return [];\n  throw error;\n}', [[3, "[]"]]],
      ['try {\n  readFileSync(file);\n} catch (error) {\n  process.stderr.write(error.message);\n}', [[3, "何も返さず続ける"]]],
      ['await readFile(file).catch((error) => console.error(error.message));', [[1, "console.error(error.message)"]]],
      ['await readFile(file).catch(console.error);', [[1, "console.error"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  return console.error(error);\n}', [[3, "console.error(error)"]]],
      ['try {\n  readFileSync(file);\n} catch (error) {\n  if (strict) throw error;\n}', [[3, "何も返さず続ける"]]],
      ['try {\n  readFileSync(file);\n} catch (error) {\n  strict && fail(error);\n}', [[3, "何も返さず続ける"]]],
      ['try {\n  readFileSync(file);\n} catch (error) {\n  if (error.code === "EACCES") throw error;\n}', [[3, "何も返さず続ける"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  if (strict) process.exitCode = 1;\n  return [];\n}', [[3, "[]"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  const message = messageOf(error);\n  console.warn(message);\n  return [];\n}', [[3, "[]"]]],
      ['for (const file of files) {\n  try {\n    readFileSync(file);\n  } catch {\n    continue;\n  }\n}', [[4, "何も返さず続ける"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  for (const line of lines) {\n    if (line) return null;\n  }\n  throw error;\n}', [[3, "null"]]],
      ['try {\n  readFileSync(file);\n} catch (error) {\n  switch (error.code) {\n    case "EACCES": throw error;\n  }\n}', [[3, "何も返さず続ける"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  try {\n    throw error;\n  } catch {\n    return null;\n  }\n}', [[3, "null"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  if (isTransient(error)) return [];\n  throw error;\n}', [[3, "[]"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  if (error.code > "ENOENT") throw error;\n  return null;\n}', [[3, "null"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  if (["ENOENT", "EACCES"].includes(error.code)) return null;\n  throw error;\n}', [[3, "null"]]],
      ['try {\n  readFileSync(file);\n} catch (error) {\n  strict ? fail(error) : retry();\n}', [[3, "何も返さず続ける"]]],
      ['function usage() {\n  if (quiet) return;\n  throw new Error("使い方");\n}\ntry {\n  readFileSync(file);\n} catch {\n  usage();\n}', [[7, "何も返さず続ける"]]],
      ['const io = { read(file) { return readFileSync(file); } };\ntry {\n  return io.read(file);\n} catch {\n  return [];\n}', [[4, "[]"]]],
      ['class Store {\n  read(file) { return readFileSync(file); }\n  rows() {\n    try {\n      return this.read(file);\n    } catch {\n      return [];\n    }\n  }\n}', [[6, "[]"]]],
      ['function rows() {\n  const NONE = [];\n  return readFile(file).catch(() => NONE);\n}', [[3, "NONE"]]],
      ['import fs from "node:fs"; try {\n  return fs["readFileSync"](file);\n} catch {\n  return [];\n}', [[3, "[]"]]],
      ['try {\n  return readFileSync.call(null, file);\n} catch {\n  return [];\n}', [[3, "[]"]]],
      ['const handlers = { empty: () => [] };\nconst rows = await readFile(file).catch(handlers.empty);', [[2, "[]"]]],
      ['let db;\ntry {\n  db = readFileSync(file);\n} catch (error) {\n  console.warn(error.message);\n  db = null;\n}', [[4, "db = null"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  io.stderr.write(error.message);\n  return null;\n}', [[3, "null"]]],
      ['function run({ say = console.log } = {}) {\n  try {\n  return readFileSync(file);\n} catch (error) {\n  say(error.message);\n  return null;\n}\n}', [[4, "null"]]],
      ['function warnOf(message) {\n  console.warn(message);\n}\ntry {\n  return readFileSync(file);\n} catch (error) {\n  warnOf(error.message);\n  return [];\n}', [[6, "[]"]]],
      ['const { warn: say } = console;\ntry {\n  return readFileSync(file);\n} catch (error) {\n  say(error);\n  return [];\n}', [[4, "[]"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  log.debug(error);\n  return null;\n}', [[3, "null"]]],
      ['function none(error) {\n  console.warn(error);\n  return [];\n}\ntry {\n  return readFileSync(file);\n} catch (error) {\n  return none(error);\n}', [[7, "none(error)"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  for (const line of lines) {\n    throw error;\n  }\n}', [[3, "何も返さず続ける"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  for (const line of lines) {\n    if (line) break;\n    throw error;\n  }\n}', [[3, "何も返さず続ける"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  do {\n    if (retry) continue;\n    throw error;\n  } while (retry);\n}', [[3, "何も返さず続ける"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  switch (kind) {\n    case 1: if (retry) break; throw error;\n    default: throw error;\n  }\n}', [[3, "何も返さず続ける"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  switch (error.code) {\n    case "ENOENT": case "EACCES": return null;\n    default: throw error;\n  }\n}', [[3, "null"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  let last;\n  last = error;\n  return null;\n}', [[3, "null"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  process.exit(0);\n}', [[3, "何も返さず続ける"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  problems.push([]);\n}', [[3, "何も返さず続ける"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  if (kind === "ENOENT") return null;\n  throw error;\n}', [[3, "null"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  if (error.code !== "ENOENT" && strict) throw error;\n  return null;\n}', [[3, "null"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  function again() {\n    again();\n  }\n  again();\n}', [[3, "何も返さず続ける"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  try {\n    throw error;\n  } finally {\n    return null;\n  }\n}', [[3, "null"]]],
      ['import { requireInput as take } from "./cli-input.mjs";\ntry {\n  return take("--spec", file);\n} catch {\n  return null;\n}', [[4, "null"]]],
      ['import * as input from "./cli-input.mjs";\ntry {\n  return input.requireInput("--spec", file);\n} catch {\n  return null;\n}', [[4, "null"]]],
      ['import { promises } from "node:fs";\nconst text = await promises.readFile(file).catch(() => null);', [[2, "null"]]],
      ['try {\n  return readFileSync.apply(null, [file]);\n} catch {\n  return [];\n}', [[3, "[]"]]],
      ['function load(file, { read = readFileSync } = {}) {\n  try {\n    return read(file);\n  } catch {\n    return null;\n  }\n}', [[4, "null"]]],
      ['function run(say = console.log) {\n  try {\n  return readFileSync(file);\n} catch (error) {\n  say(error.message);\n  return null;\n}\n}', [[4, "null"]]],
      ['let text;\ntext = readFileSync(file);\ntry {\n  return JSON.parse(text);\n} catch {\n  return [];\n}', [[5, "[]"]]],
      ['const NONE = [];\nNONE.map(show);\nObject.keys(NONE);\nconst rows = await readFile(file).catch(() => NONE);', [[4, "NONE"]]],
      ['const CODES = new Set(codes);\ntry {\n  return readFileSync(file);\n} catch (error) {\n  if (CODES.has(error.code)) return null;\n  throw error;\n}', [[4, "null"]]],
      ['const RETRY = ["EAGAIN"];\ntry {\n  return readFileSync(file);\n} catch (error) {\n  if (RETRY.includes(error.code)) return null;\n  throw error;\n}', [[4, "null"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  if (["ENOENT"].includes(kind)) return null;\n  throw error;\n}', [[3, "null"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  const label = "固定";\n  notify(label);\n  return null;\n}', [[3, "null"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  let label;\n  label = "固定";\n  notify(label);\n  return null;\n}', [[3, "null"]]],
      ['function keep(message) {\n  state.last = message;\n}\ntry {\n  return readFileSync(file);\n} catch (error) {\n  keep("固定");\n  return null;\n}', [[6, "null"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  strict ? retry() : fail(error);\n}', [[3, "何も返さず続ける"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  cleanup("固定");\n  return null;\n}', [[3, "null"]]],
      ['function show(error) {\n  console.warn(error);\n}\ntry {\n  return readFileSync(file);\n} catch (error) {\n  return show(error);\n}', [[6, "show(error)"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  switch (kind) {\n    case "ENOENT": return null;\n    default: throw error;\n  }\n}', [[3, "null"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  try {\n    return null;\n  } finally {\n    cleanup();\n  }\n}', [[3, "null"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  state.count = next();\n}', [[3, "何も返さず続ける"]]],
      ['const io = { none() { return []; } };\nconst rows = await readFile(file).catch(io.none);', [[2, "[]"]]],
      ['function none() {\n  return [];\n}\ntry {\n  return readFileSync(file);\n} catch (error) {\n  return strict ? fail(error) : none();\n}', [[6, "strict ? fail(error) : none()"]]],
      ['function none() {\n  return [];\n}\ntry {\n  return readFileSync(file);\n} catch (error) {\n  return error.code === "EACCES" ? none() : fail(error);\n}', [[6, 'error.code === "EACCES" ? none() : fail(error)']]],
      ['function none() {\n  return [];\n}\ntry {\n  return readFileSync(file);\n} catch (error) {\n  return cached ?? none();\n}', [[6, "cached ?? none()"]]],
      ['function none() {\n  return [];\n}\ntry {\n  return readFileSync(file);\n} catch (error) {\n  return (cleanup(), none());\n}', [[6, "(cleanup(), none())"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  return strict && fail(error);\n}', [[3, "strict && fail(error)"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  return strict ? void cleanup() : fail(error);\n}', [[3, "strict ? void cleanup() : fail(error)"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  while (0) {\n    throw error;\n  }\n}', [[3, "何も返さず続ける"]]],
      ['outer: for (const file of files) {\n  try {\n    use(readFileSync(file));\n  } catch (error) {\n    for (;;) {\n      if (retry) continue outer;\n      throw error;\n    }\n  }\n}', [[4, "何も返さず続ける"]]],
      ['function none(depth) {\n  return depth ? none(depth - 1) : null;\n}\ntry {\n  return readFileSync(file);\n} catch (error) {\n  return none(3);\n}', [[6, "none(3)"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  for (;;) {\n    if (retry) break;\n    throw error;\n  }\n}', [[3, "何も返さず続ける"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  while (true) {\n    if (retry) return null;\n    wait();\n  }\n}', [[3, "null"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  while (retry) {\n    throw error;\n  }\n}', [[3, "何も返さず続ける"]]],
      ['try {\n  return readFileSync(file);\n} catch (error) {\n  if ([].includes(error.code)) return null;\n  throw error;\n}', [[3, "null"]]],
    ],
    finally: [
      ['function rows() {\n  try {\n    return readFileSync(file);\n  } finally {\n    return [];\n  }\n}', [[4, "[]"]]],
      ['for (const file of files) {\n  try {\n    use(readFileSync(file));\n  } finally {\n    count = 0;\n    continue;\n  }\n}', [[4, "continue"]]],
    ],
    exists: [
      ['function text(file) {\n  if (!existsSync(file)) return null;\n  return readFileSync(file, "utf8");\n}', [[2, "null"]]],
      ['const rows = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];', [[1, "[]"]]],
      ['function rows(file) {\n  if (existsSync(file)) return readFileSync(file);\n  return [];\n}', [[2, "[]"]]],
      ['for (const file of files) {\n  if (!existsSync(file)) continue;\n  use(readFileSync(file));\n}', [[2, "continue"]]],
      ['const rows = existsSync(file) && readFileSync(file);', [[1, "existsSync(file) && …（ないとき false）"]]],
      ['const present = existsSync(file);\nfunction rows() {\n  if (!present) return [];\n  return readFileSync(file);\n}', [[3, "[]"]]],
      ['let rows = [];\nif (existsSync(file)) rows = JSON.parse(readFileSync(file, "utf8"));', [[2, "代入しないまま"]]],
      ['if (!existsSync(file) || strict) {\n  console.warn("ない");\n  return null;\n}', [[1, "null"]]],
      ['if (existsSync(file)) use(readFileSync(file)); else return [];', [[1, "[]"]]],
      ['const has = existsSync;\nfunction rows(file) {\n  if (!has(file)) return [];\n}', [[3, "[]"]]],
      ['let rows;\nif (existsSync(file)) rows = JSON.parse(readFileSync(file)); else rows = [];', [[2, "rows = []"]]],
      ['if (!existsSync(file)) rows = [];\nelse rows = JSON.parse(readFileSync(file));', [[1, "rows = []"]]],
      ['if (existsSync(file) && statSync(file).isFile()) return readFileSync(file);\nreturn null;', [[1, "null"]]],
      ['if (ready && existsSync(file)) return readFileSync(file);\nreturn null;', [[1, "null"]]],
      ['const absent = !existsSync(file);\nif (absent) return [];', [[2, "[]"]]],
      ['const present = (file) => existsSync(file);\nif (!present(file)) return [];', [[2, "[]"]]],
      ['if (existsSync(file)) return readFileSync(file);\nconsole.warn("ない");\nreturn [];', [[1, "[]"]]],
      ['if (existsSync(file)) found.set(file, readFileSync(file));', [[1, "代入しないまま"]]],
      ['const config = existsSync(file) ? file : null;', [[1, "null"]]],
      ['for (const file of files) {\n  if (!existsSync(file)) break;\n  use(readFileSync(file));\n}', [[2, "break"]]],
      ['if (existsSync(file)) {\n  prepare();\n  return file;\n}\nreturn null;', [[1, "null"]]],
      ['if (existsSync(file)) {\n  use(readFileSync(file));\n  return 1;\n}\nreturn 0;', [[1, "0"]]],
      ['if (existsSync(file)) return readFileSync(file);\ncleanup();\nreturn null;', [[1, "null"]]],
      ['const rows = !existsSync(file) ? [] : JSON.parse(readFileSync(file));', [[1, "[]"]]],
    ],
    outcome: [
      ['const rows = readInput(file, { kind: "json" }).value ?? [];', [[1, "[]"]]],
      ['const outcome = readInput(file);\nconst text = outcome.value || "既定";', [[2, '"既定"']]],
      ['const { value } = readInput(file);\nconst rows = value ?? [];', [[2, "[]"]]],
      ['const { value = [] } = readInput(file);', [[1, "[]"]]],
      ['import { readInput as take } from "./cli-input.mjs";\nconst rows = take(file).value ?? [];', [[2, "[]"]]],
    ],
  };
  for (const value of ["({ rows: [] })", "Promise.resolve([])", "Array.from([])", "new Array(0)", "String()", "null ?? []", "strict && []", "(log(), [])"]) {
    assert.deepEqual(fallbacksOf(`const rows = await readFile(file).catch(() => ${value});`), [[1, value]], value);
  }
  for (const [rule, examples] of Object.entries(bad)) {
    for (const [source, expected] of examples) assert.deepEqual(findingsOf(source), expected.map(([line, fallback]) => [rule, line, fallback]), source);
  }
});

test("読み取りを包まない catch、投げ直す catch、失敗の終了コードを立てる catch、ないときだけ値を返す catch、値のある結果は通す", () => {
  const good = [
    'function read(file, times) {\n  try {\n    return readFileSync(file);\n  } catch (error) {\n      return times > 0 ? read(file, times - 1) : fail(error);\n  }\n}',
    'function read(file, times) {\n  try {\n    return readFileSync(file);\n  } catch (error) {\n      if (times > 0) return read(file, times - 1);\n    throw error;\n  }\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  return error.code !== "ENOENT" && fail(error);\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  return strict ? void reject(error) : fail(error);\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  return (cleanup(), void reject(error));\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  while (1) {\n    if (retry) continue;\n    throw error;\n  }\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  do {\n    if (retry) continue;\n    throw error;\n  } while (true);\n}',
    'state.loading = true;\ntry {\n  return readFileSync(file);\n} finally {\n  state.loading = false;\n}',
    'let timer = start();\ntry {\n  return readFileSync(file);\n} finally {\n  timer = null;\n  cleanup();\n}',
    'function none() {\n  return [];\n}\ntry {\n  return readFileSync(file);\n} catch (error) {\n  return error.code === "ENOENT" ? none() : fail(error);\n}',
    'function none() {\n  return [];\n}\ntry {\n  return readFileSync(file);\n} catch (error) {\n  return error.code !== "ENOENT" ? fail(error) : none();\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  return (reject(error), undefined);\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  return cached ?? fail(error);\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  for (;;) {\n    throw error;\n  }\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  for (; true;) {\n    if (retry) continue;\n    throw error;\n  }\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  while (true) {\n    if (retry) wait();\n    else throw error;\n  }\n}',
    'function alive(pid) {\n  try {\n    process.kill(pid, 0);\n    return true;\n  } catch {\n    return false;\n  }\n}',
    'try {\n  return JSON.parse(text);\n} catch (error) {\n  throw new Error(`JSON として読めない: ${error.message}`);\n}',
    'function record(value) {\n  try {\n    return JSON.parse(value);\n  } catch {\n    return null;\n  }\n}',
    'try {\n  return await readFile(file, "utf8");\n} catch (error) {\n  if (error.code !== "ENOENT") throw error;\n  return { missing: file };\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  if (error.code === "ENOENT") return null;\n  throw error;\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  return error.code === "ENOTDIR" ? null : fail(error);\n}',
    'main().catch((error) => {\n  console.error(error.message);\n  process.exitCode = 1;\n});',
    'try {\n  readFileSync(file);\n} catch (error) {\n  console.error(error.message);\n  process.exitCode = 1;\n  return;\n}',
    'try {\n  readFileSync(file);\n} catch {\n  process.exit(2);\n}',
    'const rows = await readFile(file).catch((error) => [failedRow(error.message)]);',
    'const value = await fetchThing().catch(() => null);',
    'const rows = existsSync(file) ? readFileSync(file, "utf8") : fallbackText();',
    'const present = (file) => existsSync(file);',
    'new Promise((resolve, reject) => {\n  try {\n    resolve(readFileSync(file));\n  } catch (error) {\n    reject(error);\n  }\n});',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  fail(error);\n}',
    'for (const file of files) {\n  try {\n    readFileSync(file);\n  } catch (error) {\n    problems.push(`${file}: ${error.message}`);\n  }\n}\nif (problems.length > 0) process.exitCode = 1;',
    'let failure;\ntry {\n  readFileSync(file);\n} catch (error) {\n  failure = error;\n}\nif (failure) throw failure;',
    'let db;\ntry {\n  db = open(file);\n} catch (error) {\n  db = null;\n  throw error;\n}',
    'const stats = statSync(file, { throwIfNoEntry: false });\nif (!stats) return [];',
    'function load() {\n  const text = readFileSync(file);\n  return text;\n}\nfunction parse(text) {\n  try {\n    return JSON.parse(text);\n  } catch {\n    return null;\n  }\n}',
    'const rows = [];\nrows.push(first);\nconst all = await readFile(file).catch(() => rows);',
    'if (existsSync(a) && ready) start();',
    'if (existsSync(a) && statSync(a).isFile()) start();',
    'if (!existsSync(file)) {\n  console.error("ない");\n  process.exitCode = 1;\n  return;\n}',
    'for (const file of files) {\n  if (!existsSync(file)) {\n    problems.push(`${file} がない`);\n    continue;\n  }\n}',
    'const problem = existsSync(file) ? null : "ファイルがない";',
    'for (const out of outputs) {\n  if (existsSync(out)) continue;\n  build(out);\n}',
    'if (existsSync(directory)) return;\nmkdirSync(directory);',
    'if (existsSync(directory)) rmSync(directory);\nreturn null;',
    'try {\n  readFileSync(file);\n} catch (error) {\n  reject(error);\n  return;\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  problems.push(error.message);\n  return null;\n}',
    'try {\n  readFileSync(file);\n} catch (error) {\n  const message = error.message;\n  problems.push(message);\n}',
    'try {\n  readFileSync(file);\n} catch ({ message }) {\n  problems.push(message);\n}',
    'try {\n  readFileSync(file);\n} catch {\n  problems.push(`${file} を読めない`);\n}',
    'try {\n  readFileSync(file);\n} catch {\n  process.exitCode ||= 1;\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  if (error.code !== "ENOENT") throw error;\n  return null;\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  if (!(error.code === "ENOENT" || error.code === "ENOTDIR")) throw error;\n  return null;\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  if (["ENOENT", "ENOTDIR"].includes(error.code)) return null;\n  throw error;\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  if (strict) throw error;\n  else process.exitCode = 1;\n  return null;\n}',
    'function usage() {\n  throw new Error("使い方");\n}\ntry {\n  readFileSync(file);\n} catch {\n  usage();\n}',
    'try {\n  readFileSync(file);\n} catch (error) {\n  return void reject(error);\n}',
    'try {\n  dialog.open();\n  await client.access(token);\n  bucket.stat(key);\n  users.exists(id);\n} catch {\n  return false;\n}',
    'function load(file) {\n  return readFileSync(file);\n}\ntry {\n  cache.load(key);\n} catch {\n  return null;\n}',
    'const pid = Number(requireInput("--pid", file));\ntry {\n  process.kill(pid, 0);\n} catch {\n  return false;\n}',
    'const pid = requireInput("--pid", file);\ntry {\n  process.kill(pid, 0);\n} catch {\n  return false;\n}',
    'function first() {\n  const NONE = [];\n  return NONE;\n}\nconst rows = (NONE) => readFile(file).catch(() => NONE);',
    'const outcome = readInput(file);\nif (outcome.status === "found") use(outcome.value);\nconst kind = input.value ?? "text";',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  switch (error.code) {\n    case "ENOENT": return null;\n    default: throw error;\n  }\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  switch (error.code) {\n    case "EACCES": case "EPERM": throw error;\n    default: throw error;\n  }\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  const { code } = error;\n  if (code === "ENOENT") return null;\n  throw error;\n}',
    'const MISSING = new Set(["ENOENT", "ENOTDIR"]);\ntry {\n  return readFileSync(file);\n} catch (error) {\n  if (MISSING.has(error?.code)) return null;\n  throw error;\n}',
    'const MISSING = ["ENOENT"];\ntry {\n  return readFileSync(file);\n} catch (error) {\n  return MISSING.includes(error.code) ? null : fail(error);\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  if (error.code != "ENOENT") throw error;\n  return null;\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;\n  return null;\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  return error.code !== "ENOENT" ? fail(error) : null;\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  for (const line of error.message.split(separator)) {\n    problems.push(line);\n  }\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  const failure = { error };\n  state.failure = failure;\n  return null;\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  output += error.message;\n  return null;\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  log(error.message), reject(error);\n  return null;\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  strict ? reject(error) : problems.push(error);\n  return null;\n}',
    'function reportProblem(error) {\n  console.error(error.message);\n  process.exitCode = 1;\n}\ntry {\n  return readFileSync(file);\n} catch (error) {\n  reportProblem(error);\n  return null;\n}',
    'const io = { stop(error) { throw error; } };\ntry {\n  return readFileSync(file);\n} catch (error) {\n  io.stop(error);\n}',
    'const COUNTS = {};\nCOUNTS.first = 1;\nconst rows = await readFile(file).catch(() => COUNTS);',
    'const COUNTS = {};\nObject.assign(COUNTS, defaults);\nconst rows = await readFile(file).catch(() => COUNTS);',
    'if (existsSync(lock)) return "残っている";\nreturn null;',
    'if (existsSync(lock)) {\n  console.error("残っている");\n  return 1;\n}\nreturn 0;',
    'const problem = existsSync(lock) ? `${lock} が残っている` : null;',
    'const text = readInput(file).value ?? fail("読めない");',
    'import { access as allow } from "./auth.mjs";\ntry {\n  allow(token);\n} catch {\n  return false;\n}',
    'const parse = JSON.parse;\ntry {\n  return parse(text);\n} catch {\n  return null;\n}',
    'const { exec } = runner;\ntry {\n  return exec(file);\n} catch {\n  return null;\n}',
    'import fs from "node:fs";\nconst { writeFileSync } = fs;\ntry {\n  writeFileSync(file, text);\n} catch {\n  return false;\n}',
    'function send() {\n  client.post(body);\n}\ntry {\n  send();\n} catch {\n  return null;\n}\nif (!send()) return [];',
    'const say = tell;\nconst { name: call } = options;\ntry {\n  return readFileSync(file);\n} catch (error) {\n  strict ? say(error) : call(error);\n  return null;\n}',
    'let text;\ntext = compute();\ntry {\n  return JSON.parse(text);\n} catch {\n  return null;\n}',
    'const COUNTS = {};\nCOUNTS["first"] = 1;\nconst rows = await readFile(file).catch(() => COUNTS);',
    'const DEFAULTS = load();\nlet rows = [];\nconst text = await readFile(file).catch(() => DEFAULTS);\nconst last = await readFile(file).catch(() => rows);',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  if (error.code == "ENOENT") return null;\n  throw error;\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  let message;\n  message = error.message;\n  notify(message);\n  return null;\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  for (const line of error.message.split(separator)) notify(line);\n}',
    'function log(error) {\n  problems.push(error);\n}\ntry {\n  return readFileSync(file);\n} catch (error) {\n  log(error);\n  return null;\n}',
    'const stop = (error) => reject(error);\ntry {\n  return readFileSync(file);\n} catch (error) {\n  stop(error);\n  return null;\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  reject(error), log(error.message);\n  return null;\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  do {\n    if (retry) break;\n    throw error;\n  } while (retry);\n  return { error };\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  switch (kind) {\n    case 1: break;\n    default: throw error;\n  }\n  return { error };\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  try {\n    throw error;\n  } finally {\n    cleanup();\n  }\n}',
    'const rows = await readFile(file).catch(options.onError);',
    'if (!existsSync(file)) {\n  rows = [];\n  problems.push("ない");\n}',
    'if (existsSync(file)) return readFileSync(file);\nproblems.push("ない");\nreturn null;',
    'if (existsSync(file)) return readFileSync(file);\nif (strict) return null;\nthrow new Error(file);',
    'while (existsSync(file) && readFileSync(file).length > 0) next();',
    'for (; existsSync(file) && readFileSync(file).length > 0;) next();',
    'const size = existsSync(file) && readFileSync(file).length > 0 ? 1 : 2;',
    'if (!(existsSync(file) && statSync(file).isFile())) throw new Error(file);',
    'if (existsSync(lock)) return true;\nreturn false;',
    'if (existsSync(file)) use(readFileSync(file));',
    'if (existsSync(file)) use(readFileSync(file));\nreturn null;',
    'const text = ready && readFileSync(file);\nconst started = existsSync(file) && start();',
    'const { value: kind = "text" } = options;\nconst { status = "found" } = readInput(file);\nconst state = status ?? "found";',
    'if (ready) return readFileSync(file);\nreturn null;',
    'do next(); while (existsSync(file) && readFileSync(file).length > 0);',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  do {\n    throw error;\n  } while (retry);\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  try {\n    return null;\n  } finally {\n    throw error;\n  }\n}',
  ];
  for (const source of good) assert.deepEqual(fallbacksOf(source), [], source);
});

test("fs と共通の読み取りの関数はどれも読み取りとみなし、記録と変更のメソッドはどれも空のままとみなさない", () => {
  const reads = ["access", "createReadStream", "lstat", "open", "opendir", "readFile", "readdir", "readlink", "realpath", "stat"];
  for (const name of reads.flatMap((read) => (read === "createReadStream" ? [read] : [read, `${read}Sync`]))) {
    assert.deepEqual(fallbacksOf(`import fs from "node:fs";\ntry {\n  fs.${name}(file);\n} catch {\n  return null;\n}`), [[4, "null"]], name);
  }
  for (const name of ["readInput", "requireInput", "optionalInput"]) assert.deepEqual(fallbacksOf(`try {\n  ${name}(file);\n} catch {\n  return null;\n}`), [[3, "null"]], name);
  for (const method of ["push", "unshift", "splice", "set", "add", "fill"]) assert.deepEqual(fallbacksOf(`const rows = [];\nrows.${method}(first);\nconst all = await readFile(file).catch(() => rows);`), [], method);
  for (const method of ["push", "unshift", "add"]) assert.deepEqual(fallbacksOf(`try {\n  readFileSync(file);\n} catch {\n  problems.${method}("読めない");\n}`), [], method);
});

test("空の値の判定は、空の配列・表・文字列・0・null・undefined・false・空の Map と Set と、それを凍らせた値と定数だけを空とみなす", () => {
  const expression = (text) => ts.createSourceFile("x.mjs", `(${text});`, ts.ScriptTarget.Latest, true).statements[0].expression;
  for (const text of ["[]", "{}", '""', "''", "``", '"null"', '"[]"', "0", "null", "undefined", "false", "void 0", "new Map()", "new Set()", "Array()", "Array.of()", "Object.freeze([])", "a ? b : []", "a ? [] : b", '"{}"', "new Object()", "Number()", "Boolean()", "NONE"]) {
    assert.equal(isEmptyValue(expression(text), { has: (node) => node.text === "NONE" }), true, text);
  }
  for (const text of ["[1]", "{ a: 1 }", '"x"', "1", "true", "new Map(entries)", "rows", "`${x}`", "Array.of(1)", "a ? b : c", "new Array(3)", "{ ...rest }", "Object.freeze([1])"]) {
    assert.equal(isEmptyValue(expression(text), { has: (node) => node.text === "NONE" }), false, text);
  }
});

test("見つけた箇所の説明は、場所・置き換えた値・共通の読み取り関数を示し、existsSync は「ない」と「読めない」を分けられないと書く", () => {
  const [finding] = silentFallbacks("scripts/a.mjs", IMPORTS + "await readFile(f).catch(() => []);");
  const text = explainSilentFallback(finding);
  assert.match(text, /^scripts\/a\.mjs:1 読み取りの失敗を \[\] に置き換えている/u);
  assert.ok(text.includes(readerModule));
  const [exists] = silentFallbacks("scripts/b.mjs", IMPORTS + "if (!existsSync(f)) return [];");
  assert.match(explainSilentFallback(exists), /^scripts\/b\.mjs:1 existsSync の結果だけで \[\] にしている/u);
});

test("CLI は argv を読むファイルで、shebang・別名の argv・args のない parseArgs も CLI とみなす", () => {
  const clis = [
    "if (process.argv[1]) main();",
    'const flag = process["argv"][2];',
    'import { argv } from "node:process";\nmain(argv);',
    "const { argv } = process;\nmain(argv);",
    'import { parseArgs } from "node:util";\nconst { values } = parseArgs({ options: { out: { type: "string" } } });',
    'import { parseArgs as parse } from "util";\nparse();',
    "#!/usr/bin/env node\nawait main();",
    "main(globalThis.process.argv.slice(2));",
    'import proc from "node:process";\nmain(proc.argv);',
    'import * as util from "node:util";\nutil.parseArgs({ options: {} });',
    'import { parseArgs } from "node:util";\nconst config = { options: {} };\nparseArgs(config);',
    'import { parseArgs } from "node:util";\nexport const parse = (config) => parseArgs({ ...config });',
    'import util from "node:util";\nconst { parseArgs: parse } = util;\nparse({ options: {} });',
    "const p = process;\nmain(p.argv);",
    'import { argv } from "process";\nmain(argv);',
  ];
  for (const source of clis) assert.equal(isCli("cli.mjs", source), true, source);
  for (const source of ["export const argv = [];", 'import { parseArgs } from "node:util";\nexport const parse = (args) => parseArgs({ args, options: {} });', "export function parseArgs(argv) { return argv; }", "const child = { argv: [] };\nmain(child.argv);", "main(child.process.argv);", "const { argv } = child;\nconst { env } = process;\nmain(process.env, argv);", 'import * as util from "node:util";\nutil.inspect({});\nother.parseArgs({});']) {
    assert.equal(isCli("cli.mjs", source), false, source);
  }
  assert.equal(isPythonCli("import argparse\nparser = argparse.ArgumentParser()"), true);
  assert.equal(isPythonCli("import sys\nprint(sys.argv[1])"), true);
  assert.equal(isPythonCli("import os, argparse\nparser = argparse.ArgumentParser()"), true);
  assert.equal(isPythonCli("from argparse import ArgumentParser"), true);
  assert.equal(isPythonCli("def helper():\n    return 1\n"), false);
  assert.equal(isPythonCli("# argparse は使わない\nprint(1)"), false);
});

test("相対 import をたどって共通の読み取りに届くかを見る", () => {
  assert.deepEqual(localImports("scripts/core6-eval/cli.mjs", 'import { a } from "../cli-input.mjs";\nexport { b } from "./plan.mjs";\nawait import("./late.mjs");\nload("./data.mjs");\nimport ts from "typescript";'), [
    "scripts/cli-input.mjs",
    "scripts/core6-eval/plan.mjs",
    "scripts/core6-eval/late.mjs",
  ]);
  const graph = new Map([["scripts/a.mjs", ["scripts/b.mjs"]], ["scripts/b.mjs", ["scripts/a.mjs", readerModule]], ["scripts/c.mjs", []]]);
  const importsOf = (file) => graph.get(file) ?? [];
  assert.deepEqual(reachable("scripts/a.mjs", importsOf), ["scripts/a.mjs", "scripts/b.mjs", readerModule]);
  assert.deepEqual(reachable("scripts/c.mjs", importsOf), ["scripts/c.mjs"]);
});

test("node:util の parseArgs の文字列の引数を、定数・別名・展開した options も含めて取り出し、真偽の引数と自前の parseArgs は数えない", () => {
  const util = 'import { parseArgs } from "node:util";\n';
  const inline = util + 'parseArgs({ options: { snapshot: { type: "string" }, "r2-orphans": { type: "string" }, keep: { type: "boolean" } } });';
  assert.deepEqual([...stringOptions("a.mjs", inline)], ["--snapshot", "--r2-orphans"]);
  const hoisted = util + 'const OPTIONS = Object.freeze({ device: { type: "string" }, help: { type: "boolean" } });\nparseArgs({ args: argv, options: OPTIONS, strict: true });';
  assert.deepEqual([...stringOptions("a.mjs", hoisted)], ["--device"]);
  const aliased = 'import { parseArgs as parse } from "util";\nconst SHARED = { config: { type: "string" } };\nparse({ options: { ...SHARED, out: { type: "string" } } });';
  assert.deepEqual([...stringOptions("a.mjs", aliased)], ["--config", "--out"]);
  assert.deepEqual([...stringOptions("a.mjs", util + 'const options = { snapshot: { type: "string" } };\nparseArgs({ options });')], ["--snapshot"]);
  assert.deepEqual([...stringOptions("a.mjs", 'import * as util from "node:util";\nutil.parseArgs({ options: { at: { type: "string" } } });')], ["--at"]);
  assert.deepEqual([...stringOptions("a.mjs", 'import util from "node:util";\nconst config = { options: { since: { type: "string" } } };\nutil.parseArgs(config);')], ["--since"]);
  assert.deepEqual([...stringOptions("a.mjs", 'function parseArgs(options) { return options; }\nparseArgs({ options: { out: { type: "string" } } });')], []);
  assert.deepEqual([...mentionedFlags("a.mjs", 'if (token === "--criteria") x = options["run-id"];\nconst word = "criteria";')], ["--criteria", "--run-id"]);
});

test("手書きの引数の解析が比べる --名前 を、等号・case・includes などの表と引数・startsWith・表の見出し・定数から取り出し、子プロセスに渡す引数は数えない", () => {
  const source = [
    'const OPTION_NAMES = ["--since", "--until"];',
    'const COMMANDS = new Map([["weekly", new Map([["--week", "week"]])]]);',
    'if (argv[i] === "--a") first = argv[++i];',
    'if (mode !== "--prune") fail();',
    'switch (name) { case "--branch": break; }',
    'if (OPTION_NAMES.includes(name)) take(name);',
    'if (["--base", "--head"].indexOf(name) >= 0) take(name);',
    'COMMANDS.get(command);',
    'spawnSync("git", ["ls-tree", "--name-only", head]);',
    'const args = ["deploy", "--config", file];',
    'const usage = "使い方: --env <名前>";',
    'const out = argv[argv.indexOf("--out") + 1];',
    'if (argv.includes("--write")) write();',
    'if (token.startsWith("--review=")) review = token;',
    'const PREFIX = "--prefix=";\nif (token.startsWith(PREFIX)) prefix = token;',
    'const given = new Set(argv);\nif (given.has("--force") || given.get("--level")) go();',
    'if ("--left" == token || token != "--right") go();',
    'const BASE = ["--spread"];\nif ([...BASE, "--x"].includes(token)) go();',
    'gitArgs.push("--cached");',
    'const last = argv[argv.lastIndexOf("--last") + 1];',
    'const HANDLERS = { "--snapshot": readSnapshot };',
    'let mode = "--mode";\nif (token === mode) mode = next();',
    'const RESTORED = "--restored";\nif (token === RESTORED) restored = next();',
    'const added = new Set([...changed("A"), ...paths("ls-files", "--others", "--exclude-standard")]);\nif (added.has(file)) use(file);',
    'const gitArgs = ["ls-files", "--cached"];\nspawnSync("git", gitArgs);\nfunction uses(gitArgs) { return gitArgs.includes("x"); }',
    'parseFlags(argv, new Map([["--name", "name"]]));',
  ].join("\n");
  assert.deepEqual([...comparedFlags("a.mjs", source)].toSorted(), ["--a", "--base", "--branch", "--force", "--head", "--last", "--left", "--level", "--name", "--out", "--prefix", "--prune", "--restored", "--review", "--right", "--since", "--snapshot", "--spread", "--until", "--week", "--write", "--x"]);
});

const input = (overrides = {}) => ({
  argument: "--spec",
  label: "--spec",
  argv: ["--spec", "{input}"],
  fixture: { name: "spec.json", file: "{" },
  ...overrides,
});
const programOf = (sources, imports = () => [readerModule]) => ({ clis: Object.keys(sources), sourceOf: (file) => sources[file], importsOf: imports });
const PARSE_ARGS_CLI = 'import { parseArgs } from "node:util";\nparseArgs({ options: { spec: { type: "string" }, at: { type: "string" } } });';

test("台帳は、パスを取る CLI に試験を、取らない CLI に理由を求め、台帳にない CLI と古い行を落とす", () => {
  const program = programOf({ "scripts/a.mjs": "", "scripts/b.mjs": "", "scripts/c.mjs": "", "scripts/d.py": "" });
  assert.deepEqual(manifestProblems({ "scripts/a.mjs": { inputs: [input()] }, "scripts/b.mjs": { none: "引数を取らない" }, "scripts/c.mjs": { exempt: "dev-base の正本" }, "scripts/d.py": { exempt: "Python" } }, program), []);
  const problems = manifestProblems({ "scripts/a.mjs": { inputs: [input()] }, "scripts/gone.mjs": { none: "引数を取らない" } }, program);
  for (const expected of ["scripts/b.mjs は引数を読む CLI だが scripts/cli-inputs.json にない", "scripts/c.mjs は引数を読む CLI だが", "scripts/d.py は引数を読む CLI だが", "scripts/gone.mjs は scripts/ の引数を読む CLI ではない"]) {
    assert.ok(problems.some((problem) => problem.includes(expected)), `${expected}\n${problems.join("\n")}`);
  }
});

test("解析する --名前 は、どれも inputs の試験か flags の理由のどちらかに書かないと落とす", () => {
  const program = programOf({ "scripts/a.mjs": PARSE_ARGS_CLI });
  assert.deepEqual(manifestProblems({ "scripts/a.mjs": { inputs: [input()], flags: { "--at": "時刻" } } }, program), []);
  const missingAt = manifestProblems({ "scripts/a.mjs": { inputs: [input()] } }, program);
  assert.deepEqual(missingAt, [`scripts/a.mjs: 引数 --at が ${manifestFile} にない。パスや証跡なら inputs に試験を書き、そうでないなら flags に理由（真偽の引数ならそう書く）を書く`]);
  const noneHidesPath = manifestProblems({ "scripts/a.mjs": { none: "パスを取らない", flags: { "--at": "時刻" } } }, program);
  assert.ok(noneHidesPath.some((problem) => problem.includes("引数 --spec が")), noneHidesPath.join("\n"));
  const stale = manifestProblems({ "scripts/a.mjs": { inputs: [input()], flags: { "--at": "時刻", "--gone": "消した" } } }, program);
  assert.ok(stale.some((problem) => problem.includes("flags の --gone は CLI のソースにない")), stale.join("\n"));
  const both = manifestProblems({ "scripts/a.mjs": { inputs: [input()], flags: { "--at": "時刻", "--spec": "x" } } }, program);
  assert.ok(both.some((problem) => problem.includes("--spec は inputs と flags の両方にある")), both.join("\n"));
});

test("手書きの引数の解析が比べる --名前 も、inputs の試験か flags の理由がなければ落とす", () => {
  const program = programOf({ "scripts/a.mjs": 'for (const name of argv) {\n  if (name === "--snapshot") snapshot = next();\n  else if (name === "--push") push = true;\n}' });
  const missing = manifestProblems({ "scripts/a.mjs": { none: "パスを取らない" } }, program);
  assert.deepEqual(missing.map((problem) => problem.split(" が ")[0]).toSorted(), ["scripts/a.mjs: 引数 --push", "scripts/a.mjs: 引数 --snapshot"]);
  assert.deepEqual(manifestProblems({ "scripts/a.mjs": { none: "パスを取らない", flags: { "--push": "真偽の引数", "--snapshot": "名前" } } }, program), []);
});

test("引数を import 先の共通の解析で読む CLI も照合し、import 先が別の CLI ならその引数は求めない", () => {
  const parser = "scripts/parser.mjs";
  const other = "scripts/other.mjs";
  const cli = "scripts/a.mjs";
  const sources = { [cli]: "", [parser]: 'if (flag === "--backup") backup = next();', [other]: 'if (process.argv[2] === "--prune") prune();' };
  const program = { clis: [cli, other], sourceOf: (file) => sources[file], importsOf: (file) => (file === cli ? [parser, other] : []) };
  const problems = manifestProblems({ [cli]: { none: "パスを取らない" }, [other]: { none: "パスを取らない", flags: { "--prune": "真偽の引数" } } }, program);
  assert.deepEqual(problems.map((problem) => problem.split(" が ")[0]), [`${cli}: 引数 --backup`]);
});

test("git が数えるファイルが作業ツリーで消えていても落ちず、台帳が JSON の null なら台帳の問題として示す", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "silent-none-fallback-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "scripts"));
  await writeFile(path.join(root, manifestFile), '{ "scripts/kept.mjs": { "none": "引数を取らない" } }');
  for (const name of ["kept.mjs", "gone.mjs"]) await writeFile(path.join(root, "scripts", name), "#!/usr/bin/env node\n");
  execFileSync("git", ["init", "--quiet"], { cwd: root });
  execFileSync("git", ["add", "--all"], { cwd: root });
  await rm(path.join(root, "scripts/gone.mjs"));
  assert.deepEqual(check(root), { clis: ["scripts/kept.mjs"], manifest: { "scripts/kept.mjs": { none: "引数を取らない" } }, problems: [] });
  await writeFile(path.join(root, manifestFile), "null");
  assert.deepEqual(check(root).problems, [`入力を読めない: ${path.join(root, manifestFile)}（CLI の入力の台帳）: 「CLI のパス: 扱い」の表にする`]);
  await rm(path.join(root, manifestFile));
  assert.match(check(root).problems.join("\n"), /^入力がない: .*cli-inputs\.json（CLI の入力の台帳）$/u);
});

test("台帳の行の形が崩れていれば、試験が空振りしないように落とす", () => {
  const problemsOf = (entry, file = "scripts/a.mjs") => manifestProblems({ [file]: entry }, programOf({ [file]: "" }));
  const expectations = [
    [{ none: "理由", inputs: [input()] }, /どれか1つだけ/u],
    [{ none: "" }, /none に理由を書く/u],
    [{ exempt: 1 }, /exempt に理由を書く/u],
    [{ exempt: "理由", flags: { "--a": "x" } }, /flags は inputs か none と一緒に/u],
    [{ none: "理由", flags: {} }, /flags は inputs か none と一緒に/u],
    [{ none: "理由", flags: { a: "x" } }, /--name の形にする/u],
    [{ none: "理由", flags: { "--a": "" } }, /flags の --a にパスでない理由を書く/u],
    [{ none: "理由", extra: 1 }, /知らない項目 extra/u],
    [{ inputs: [] }, /inputs は空でない配列/u],
    [{ inputs: [input({ argv: ["spec.json"] })] }, /ちょうど1か所に \{input\} を入れる/u],
    [{ inputs: [input({ argv: ["{input}", "{input}"] })] }, /ちょうど1か所に \{input\} を入れる/u],
    [{ inputs: [input({ argv: "{input}" })] }, /argv は CLI に渡す引数の配列/u],
    [{ inputs: [input({ argument: "" })] }, /argument に引数の名前/u],
    [{ inputs: [input({ label: "" })] }, /label に CLI が/u],
    [{ inputs: [input({ label: { missing: "a" } })] }, /label に CLI が/u],
    [{ inputs: [input({ note: "" })] }, /note は空でない文字列/u],
    [{ inputs: [input({ fixture: { name: "spec.json" } })] }, /file（中身の文字列）か directory/u],
    [{ inputs: [input({ fixture: { name: "a/b", file: "" } })] }, /fixture.name は \/ を含まない/u],
    [{ inputs: [input({ fixture: { name: "d", directory: { "../escape": "" } } })] }, /fixture.directory は空でない/u],
    [{ inputs: [input({ fixture: { name: "d", directory: {} } })] }, /fixture.directory は空でない/u],
    [{ inputs: [input({ prepare: [] })] }, /prepare は空でない/u],
    [{ inputs: [input({ missing: ["{missing}"] })] }, /知らない項目 missing/u],
    [{ inputs: ["--spec"] }, /argument・label・argv・fixture を持つ表/u],
  ];
  for (const [entry, pattern] of expectations) {
    const problems = problemsOf(entry);
    assert.ok(problems.some((problem) => pattern.test(problem)), `${JSON.stringify(entry)}:\n${problems.join("\n")}`);
  }
  assert.ok(problemsOf({ inputs: [input()] }, "scripts/a.py").some((problem) => problem.includes("Python の CLI は")));
  assert.deepEqual(manifestProblems({ "scripts/a.mjs": { inputs: [input({ label: { missing: "a", unreadable: "b" } })] } }, programOf({ "scripts/a.mjs": "" })), []);
});

test("パスを取ると書いた CLI が共通の読み取りに届かなければ落とす", () => {
  const problems = manifestProblems({ "scripts/a.mjs": { inputs: [input()] } }, programOf({ "scripts/a.mjs": "" }, () => []));
  assert.deepEqual(problems, [`scripts/a.mjs: 入力を ${readerModule} の readInput・requireInput で読んでいない（import をたどって届かない）`]);
});

const manifest = JSON.parse(readFileSync(path.join(repositoryRoot, manifestFile), "utf8"));
const REVIEWED_INPUTS = Object.freeze([
  "scripts/acceptance-plan.mjs --criteria",
  "scripts/bootstrap-owner.mjs --config",
  "scripts/bootstrap-owner.mjs --persist-to",
  "scripts/branch-coverage.mjs --raw",
  "scripts/changed-branches.mjs --records",
  "scripts/core6-eval/cli.mjs dataset.json",
  "scripts/core6-eval/cli.mjs review.json",
  "scripts/core6-eval/manual-trial/cli.mjs 新しいディレクトリ",
  "scripts/core6-eval/manual-trial/cli.mjs 試しのディレクトリ",
  "scripts/core6-eval/manual-trial/cli.mjs 試しのディレクトリ",
  "scripts/fuzz-release.mjs 反例と検索結果の JSON",
  "scripts/handoff-brief.mjs 依頼の JSON",
  "scripts/mistakes-check.mjs harness の設定",
  "scripts/mistakes-check.mjs 指摘の台帳",
  "scripts/ops-kpi.mjs --config",
  "scripts/ops-kpi.mjs --persist-to",
  "scripts/recovery-drill.mjs --snapshot",
  "scripts/recovery-reapply.mjs --before",
  "scripts/recovery-reapply.mjs --restored",
  "scripts/recovery-reapply.mjs --snapshot",
  "scripts/requirements-checksums.mjs リポジトリの root",
  "scripts/requirements-checksums.mjs 版のディレクトリ",
  "scripts/verify-app.mjs --evidence",
  "scripts/verify-app.mjs --evidence",
  "scripts/verify-app.mjs --verify-log",
  "scripts/verify-app.mjs <scenario>",
]);
const REVIEWED_EXEMPT = Object.freeze(["scripts/check_pstack.py", "scripts/harness-check.mjs", "scripts/import_pstack.py"]);

test("試験を持つ入力と対象外の CLI は、レビューした一覧と一致する（inputs を none に書き換えて試験を消すと落ちる）", () => {
  const inputs = Object.entries(manifest).flatMap(([file, entry]) => (entry.inputs ?? []).map((item) => `${file} ${item.argument}`)).toSorted();
  assert.deepEqual(inputs, [...REVIEWED_INPUTS].toSorted());
  assert.deepEqual(Object.keys(manifest).filter((file) => Object.hasOwn(manifest[file], "exempt")).toSorted(), REVIEWED_EXEMPT);
});

test("このリポジトリの scripts/ は台帳どおりで、読み取りの失敗を空の値に置き換える箇所がない", () => {
  const result = check();
  assert.deepEqual(result.problems, []);
  assert.ok(result.clis.length > 0);
  assert.match(summary(result), new RegExp(`^silent-none-fallback: CLI \\d+ 本（入力 ${REVIEWED_INPUTS.length} 個・試験 ${REVIEWED_INPUTS.length * 2} 件を持つ`, "u"));
});

test("引数を渡すと、黙って無視せず使い方の誤りで止まる（pnpm check:harness --prune の引数はこの検査に渡る）", () => {
  const errors = [];
  assert.equal(run({ argv: ["--prune"], log: () => {}, error: (line) => errors.push(line) }), USAGE_EXIT);
  assert.match(errors.join("\n"), /引数を取らない: --prune。harness-check の --prune などは `node scripts\/harness-check\.mjs --prune` で直接実行する/u);
  const command = spawnSync(process.execPath, [path.join(repositoryRoot, "scripts/silent-none-fallback.mjs"), "--prune"], { encoding: "utf8" });
  assert.equal(command.status, USAGE_EXIT);
});

test("pnpm check:harness は harness-check のあとにこの検査を走らせる（CI の Check agent guardrails と pre-push が通る道）", () => {
  const { scripts } = JSON.parse(readFileSync(path.join(repositoryRoot, "package.json"), "utf8"));
  assert.ok(scripts["check:harness"].split(" && ").includes("node scripts/silent-none-fallback.mjs"), scripts["check:harness"]);
});
