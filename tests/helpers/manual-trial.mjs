import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { writeSample } from "../../scripts/core6-eval/manual-trial/sample.mjs";

export async function temporaryDirectory(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "manual-trial-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

export async function sampleTrial(t) {
  const directory = path.join(await temporaryDirectory(t), "trial");
  await writeSample(directory);
  return directory;
}
