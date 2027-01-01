import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { encodeWhitePngBase64 } from "../../../packages/contracts/dist/png-output.js";
import { readInput, requireInput } from "../../cli-input.mjs";
import { parseReplies } from "./fake.mjs";
import { assertOutsideGit } from "./inputs.mjs";
import { TrialError } from "./trial-error.mjs";

const source = fileURLToPath(new URL("sample/", import.meta.url));
const A4_AT_LONG_SIDE_1568 = { width: 1_109, height: 1_568 };

export async function writeSample(directory) {
  const parent = path.dirname(path.resolve(directory));
  requireInput("見本を作る場所", parent, { kind: "directory" });
  assertOutsideGit(parent);
  if (readInput(directory, { kind: "link-stats" }).status !== "missing") throw new TrialError("見本は、まだ無いディレクトリに作る");
  mkdirSync(directory, { mode: 0o700 });
  cpSync(source, directory, { recursive: true });
  const { scans } = requireInput("偽の応答", path.join(source, "fake-replies.json"), { kind: "json", parse: parseReplies });
  const blankPage = Buffer.from(await encodeWhitePngBase64(A4_AT_LONG_SIDE_1568.width, A4_AT_LONG_SIDE_1568.height), "base64");
  for (const name of Object.keys(scans)) writeFileSync(path.join(directory, "scans", `${name}.png`), blankPage);
}
