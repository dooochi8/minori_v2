import { ImageRecoveryGuide } from "../acceptance-recovery/guide";
import { ACCEPTANCE_RECOVERY } from "../acceptance-recovery/table.js";
import { AiResultMessage, RunStateSummary } from "../ai-results/components";
import { GenerationDoneMark } from "../generation-done-mark";
import { GenerationProgress } from "../generation-progress";
import { ImageGenerationPlaceholder } from "./components";
import { imageRefusalMessage, imageResultCopy, unreadableRunMessage } from "./copy";
import type { useImageGeneration } from "./hooks";
import type { ImageFeatureId } from "./model";

export function ImageGenerationResultPanel({ featureId, generation }: {
  readonly featureId: ImageFeatureId;
  readonly generation: Pick<ReturnType<typeof useImageGeneration>, "state" | "availability" | "busy" | "generating" | "submittedHere" | "runSucceededHere" | "sourceRunId" | "refresh">;
}) {
  const copy = imageResultCopy[featureId];
  const { state } = generation;
  const { rows } = ACCEPTANCE_RECOVERY[featureId];
  return (
    <div className="compose-layout__result image-generation-panel" data-busy={generation.busy || undefined} aria-live="polite" aria-busy={generation.busy}>
      {generation.generating ? <>
        <GenerationProgress making="image" reveal={generation.submittedHere} />
        <ImageGenerationPlaceholder />
      </> : null}
      {generation.submittedHere ? <AiResultMessage title={copy.submittingTitle}>送信を確認しています。重複して送信する必要はありません。</AiResultMessage> : null}
      {state.kind === "loading" && !generation.submittedHere ? <AiResultMessage title="保存した実行結果を確認しています…">現在の園と本人の結果を取得しています。</AiResultMessage> : null}
      {state.kind === "ready" ? <>
        <RunStateSummary run={state.run} imageHeading={<>{copy.savedHeading}<GenerationDoneMark shown={generation.runSucceededHere} /></>} />
        <button className="compose-copy" type="button" onClick={generation.refresh} disabled={generation.busy && state.observing}>状態を再確認</button>
      </> : null}
      {state.kind === "unknown" ? <AiResultMessage title="実行の成否を確認できません">
        <ImageRecoveryGuide recovery={rows[state.runId === null ? "acceptance_unknown" : "run_unread"]} onRecheckRun={generation.refresh} />
      </AiResultMessage> : null}
      {state.kind === "unreadable" ? <AiResultMessage title="この実行は、この画面では開けません">
        <ImageRecoveryGuide recovery={rows.run_unreadable} onRecheckRun={generation.refresh}>{unreadableRunMessage(featureId, state.reason, generation.availability)}</ImageRecoveryGuide>
      </AiResultMessage> : null}
      {state.kind === "failed" ? <AiResultMessage title="生成を開始できませんでした" tone="error">
        {state.refusal.kind === "conflict"
          ? <ImageRecoveryGuide recovery={rows.acceptance_conflict} onRecheckRun={generation.refresh} />
          : imageRefusalMessage(state.refusal)}
        {generation.sourceRunId === null ? null : <><p>元の実行状態を再確認してから、再生成してください。入力内容は保持しています。</p><button className="compose-copy" type="button" onClick={generation.refresh}>状態を再確認</button></>}
      </AiResultMessage> : null}
    </div>
  );
}
