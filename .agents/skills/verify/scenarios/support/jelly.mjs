import { runAndArm } from "./frame-watch.mjs";

const REST_FRAMES = 12;
const QUIET_MS = 600;
const SETTLE_LIMIT_MS = 8_000;
const WAITING_REPLAY_MS = 2_600;
const LONGER_THAN_ONE_REPLAY_MS = WAITING_REPLAY_MS + 400;
const LONGER_THAN_TWO_REPLAYS_MS = 2 * WAITING_REPLAY_MS + 400;
const PREPARED_BY_JELLY = ":has(> svg > g:is([transform], [mask]))";

async function startPoseWatch(page, target, watchMs) {
  return page.evaluateHandle(({ target, watchMs, restFrames, limitMs }) => {
    const find = () => typeof target === "string" ? document.querySelector(target) : target;
    const poseOf = (icon) => [...icon.querySelectorAll("[transform], [opacity]")].map((part) => `${part.getAttribute("transform")}/${part.getAttribute("opacity")}`).join(" ");
    const watch = { poses: [], settled: false, done: false, armedAt: null };
    let firstSeenAt = null;
    let still = 0;
    const sample = (now) => {
      const icon = find();
      if (icon !== null) {
        firstSeenAt ??= now;
        const pose = poseOf(icon);
        still = pose === watch.poses.at(-1) ? still + 1 : 0;
        watch.poses.push(pose);
      }
      if (watch.armedAt !== null) {
        const watchedLongEnough = firstSeenAt !== null && now - Math.max(watch.armedAt, firstSeenAt) >= watchMs;
        watch.settled = watchedLongEnough && still >= restFrames;
        watch.done = watch.settled || now - watch.armedAt >= limitMs;
      }
      if (!watch.done) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
    return watch;
  }, { target, watchMs, restFrames: REST_FRAMES, limitMs: watchMs + SETTLE_LIMIT_MS });
}

function summarize({ poses, settled }) {
  const moved = poses.map((pose) => pose !== poses.at(-1));
  return {
    appeared: poses.length > 0,
    settled,
    returned: settled && poses[0] === poses.at(-1),
    movedFrames: moved.filter(Boolean).length,
    plays: moved.filter((now, index) => now && !moved[index - 1]).length,
  };
}

async function watchPoses(page, target, watchMs, act) {
  const watch = await startPoseWatch(page, target, watchMs);
  try {
    await runAndArm(watch, act);
    await page.waitForFunction((state) => state.done, watch);
    return summarize(await watch.evaluate(({ poses, settled }) => ({ poses, settled })));
  } finally {
    await watch.dispose();
  }
}

export async function expectJelly(expect, icon, name, moves, act) {
  const handle = await icon.elementHandle();
  try {
    const watched = await watchPoses(icon.page(), handle, QUIET_MS, act);
    const kept = moves ? watched.movedFrames >= 5 && watched.returned : watched.settled && watched.movedFrames === 0;
    expect(kept, `${name}: 絵は${moves ? "動いて元の形へ戻る" : "動かない"}はず: ${JSON.stringify(watched)}`);
    return watched;
  } finally {
    await handle.dispose();
  }
}

export async function expectJellyArrival(expect, page, selector, name, moves, act) {
  const watched = await watchPoses(page, `${selector}${PREPARED_BY_JELLY}`, LONGER_THAN_ONE_REPLAY_MS, act);
  const kept = watched.settled && (moves ? watched.movedFrames >= 5 && watched.plays === 1 : watched.movedFrames === 0);
  expect(kept, `${name}: 絵は出たときに${moves ? "一度だけ動いて止まる" : "動かない"}はず: ${JSON.stringify(watched)}`);
  return watched;
}

export async function expectJellyReplays(expect, page, selector, name, moves) {
  const watched = await watchPoses(page, `${selector}${PREPARED_BY_JELLY}`, LONGER_THAN_TWO_REPLAYS_MS, async () => undefined);
  const kept = watched.settled && (moves ? watched.plays >= 2 : watched.movedFrames === 0);
  expect(kept, `${name}: 待っている間、絵は${moves ? "くり返し動く" : "動かない"}はず: ${JSON.stringify(watched)}`);
  return watched;
}

export async function mousePress(page, button) {
  await button.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
  const box = await button.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.up();
}
