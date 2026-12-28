import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

export const TEST_FILE = /\.test\.[cm]?[jt]sx?$/u;

export function repositoryFiles(root, pathspecs) {
  const listed = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...pathspecs], { cwd: root, encoding: "utf8" });
  if (listed.status !== 0) throw new Error(`${pathspecs.join("、")} のファイルを git ls-files で集められなかった: ${listed.error?.message ?? listed.stderr.trim()}`);
  return [...new Set(listed.stdout.split("\0"))].filter((file) => file !== "" && existsSync(path.join(root, file))).toSorted();
}
