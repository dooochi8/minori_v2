import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

const FROZEN_EVIDENCE = [
  "docs/poc/ios-auth-short-lived-token.md",
  "poc/ios-auth/short-lived-token/",
  "docs/verification/hirano378-garden-retention-20261019/evidence-index.json",
];

const MAC_HOME_PATH = /\/Users\/(?!you\/)[A-Za-z0-9._-]+\//u;
const CONCRETE_WORKERS_DEV_HOST = /\b[a-z0-9-]+\.(?!example\.)[a-z0-9-]+\.workers\.dev\b/u;

function findPublicRepoLeaks(file, text) {
  const leaks = [];
  if (MAC_HOME_PATH.test(text)) leaks.push(`${file}: macOS のホームディレクトリの絶対パス`);
  if (CONCRETE_WORKERS_DEV_HOST.test(text)) leaks.push(`${file}: アカウントのサブドメインを含む workers.dev の URL`);
  return leaks;
}

function isFrozenEvidence(file) {
  return FROZEN_EVIDENCE.some((frozen) => (frozen.endsWith("/") ? file.startsWith(frozen) : file === frozen));
}

function trackedTextFiles() {
  const listed = execFileSync("git", ["grep", "-I", "-l", "-e", ""], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return listed.split("\n").filter(Boolean);
}

test("detects home paths and concrete workers.dev hosts", () => {
  assert.equal(findPublicRepoLeaks("a.md", `PATH=/Users/${"someone"}/.nvm/bin`).length, 1);
  assert.equal(findPublicRepoLeaks("a.md", `https://minori-v2-dev.${"someaccount"}.workers.dev`).length, 1);
  assert.deepEqual(findPublicRepoLeaks("a.md", "PATH=$HOME/.nvm/bin"), []);
  assert.deepEqual(findPublicRepoLeaks("a.md", "cd /Users/you/dev"), []);
  assert.deepEqual(findPublicRepoLeaks("a.md", "https://minori-v2-dev.<account-subdomain>.workers.dev"), []);
  assert.deepEqual(findPublicRepoLeaks("a.md", "https://minori-v2-dev.example.workers.dev"), []);
  assert.deepEqual(findPublicRepoLeaks("a.mjs", "config.workers_dev === true"), []);
});

test("tracked files outside frozen evidence carry no machine paths or account hosts", () => {
  const leaks = trackedTextFiles()
    .filter((file) => !isFrozenEvidence(file))
    .flatMap((file) => findPublicRepoLeaks(file, readFileSync(path.join(root, file), "utf8")));
  assert.deepEqual(leaks, []);
});
