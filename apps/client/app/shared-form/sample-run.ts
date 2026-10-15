export type SampleRunMode = "initial" | "regenerate";

export function nextCompletedDraft(
  previousTurn: number,
  mode: SampleRunMode,
): { readonly turn: number; readonly draft: string } {
  const turn = mode === "initial" ? 1 : previousTurn + 1;
  return {
    turn,
    draft: turn === 1
      ? "合成の下書きです。送信はしません。"
      : `再生成の原文です。${turn}回目。送信はしません。`,
  };
}
