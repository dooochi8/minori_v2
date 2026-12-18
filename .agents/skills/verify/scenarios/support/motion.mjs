export const SETTLE_ROUNDS = 10;

export function settleMotion(page) {
  return page.evaluate(async (rounds) => {
    const running = () => document.getAnimations()
      .filter((animation) => animation.playState === "running" && Number.isFinite(animation.effect?.getComputedTiming().endTime));
    for (let round = 0; round < rounds; round += 1) {
      const animations = running();
      if (animations.length === 0) return;
      await Promise.all(animations.map((animation) => animation.finished.catch(() => undefined)));
    }
    throw new Error(`${rounds} 回待っても有限のアニメーションが動き続けている`);
  }, SETTLE_ROUNDS);
}
