import { rename } from "node:fs/promises";
import path from "node:path";

export const TRACE_FILE = "trace.zip";
export const RETAKE_LIMIT = 3;
export const RETAKE_BUDGET_MS = 12 * 60 * 1000;
export const RECORDING_OVERHEAD = 1.25;

export function videoFile(index) {
  return index === 0 ? "video.webm" : `video-${index + 1}.webm`;
}

export function recordingRequested(value) {
  if (value === undefined) return false;
  if (value === true) return true;
  throw new Error(`--record は値を取らない（「${value}」を受け取った）。シナリオ名は --record より前に書く`);
}

const NO_RECORDER = Object.freeze({
  contextOptions: {},
  start: async () => undefined,
  finish: async (context) => {
    await context.close();
    return null;
  },
});

function videoRecorder(directory, viewport) {
  const pages = [];
  return {
    contextOptions: { recordVideo: { dir: directory, size: viewport } },
    start: async (context) => {
      context.on("page", (page) => pages.push(page));
      await context.tracing.start({ screenshots: true, snapshots: true });
    },
    finish: async (context) => {
      await context.tracing.stop({ path: path.join(directory, TRACE_FILE) });
      await context.close();
      const videos = [];
      for (const [index, page] of pages.entries()) {
        await rename(await page.video().path(), path.join(directory, videoFile(index)));
        videos.push(videoFile(index));
      }
      return { trace: TRACE_FILE, videos };
    },
  };
}

export function createRecorder({ record, directory, viewport }) {
  return record ? videoRecorder(directory, viewport) : NO_RECORDER;
}

export function scenariosToRetake(results, limit = RETAKE_LIMIT) {
  return results.filter((result) => result.status !== "passed").slice(0, limit);
}

export function retakeEstimateMs(failed) {
  return Math.ceil(failed.durationMs * RECORDING_OVERHEAD);
}

export async function retakeFailures(results, { retake, startedAt, now = Date.now, budgetMs = RETAKE_BUDGET_MS, log = console.log, limit = RETAKE_LIMIT }) {
  const retaken = [];
  for (const failed of scenariosToRetake(results, limit)) {
    const estimateMs = retakeEstimateMs(failed);
    if (now() - startedAt + estimateMs > budgetMs) {
      log(`撮り直しを省く: ${failed.name}（目安 ${Math.ceil(estimateMs / 1000)} 秒の撮り直しが、suite の開始から ${Math.round(budgetMs / 60000)} 分の枠に収まらない）`);
      continue;
    }
    log(`撮り直し: ${failed.name}（trace と動画つき。結果は判定に使わない）`);
    try {
      retaken.push({ name: failed.name, status: await retake(failed) });
    } catch (error) {
      log(`撮り直しに失敗: ${failed.name}（${error.message}）`);
      retaken.push({ name: failed.name, status: "error" });
    }
  }
  return retaken;
}
