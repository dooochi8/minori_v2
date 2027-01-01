import { useState } from "react";
import { GardenSelector } from "../garden-selector";
import type { GardenState } from "../garden-model";
import { TERMS_CONSENT_REQUIRED_MESSAGE } from "../consent/required-copy.js";
import { useAbortScope } from "../platform/use-abort-scope.js";
import { createPngUpload, type UploadFailure, type UploadPhase } from "./model";
import { browserImageDecoder } from "./browser-image-decoder";
import { availablePngCompression } from "./png-encoder";
import { MAX_SOURCE_IMAGE_BYTES, PNG_LONG_EDGE_STEPS, prepareImageForUpload, type PreparedImage, type PrepareFailure } from "./prepare-image";

const phases: Record<UploadPhase, string> = {
  checking: "現在の本人と園を確認しています…",
  initializing: "アップロードの準備をしています…",
  uploading: "画像を送信しています…",
  verifying: "送信した画像を確認しています…",
};
const preparationFailures: Record<PrepareFailure, string> = {
  empty: "空の画像は選べません。別の画像を選んでください。",
  source_too_large: `${MAX_SOURCE_IMAGE_BYTES / 1024 / 1024} MiBを超える画像は選べません。別の画像を選んでください。`,
  unsupported_type: "写真（JPEG）かPNGの画像を選んでください。",
  invalid_name: "画像のファイル名を短くし、前後の空白を除いてください。",
  unreadable: "この画像を読み込めませんでした。別の写真かPNGの画像を選んでください。",
};
const failures: Record<UploadFailure, string> = {
  invalid: "画像または応答を確認できません。選び直してください。",
  unauthorized: "ログイン状態が変わりました。本人確認後に選び直してください。",
  consent_required: TERMS_CONSENT_REQUIRED_MESSAGE,
  forbidden: "この園で画像を利用する権限を確認できません。園と所属を確認してください。",
  unavailable: "画像アップロードは接続準備中、または一時的に利用できません。完了していません。",
  expired: "送信期限が切れました。画像を選び直し、新しいアップロードを開始してください。",
  rejected: "送った画像を確認できませんでした。別の写真かPNGの画像を選び直してください。",
  failed: "完了を確認できませんでした。「同じ送信を再試行」で続きを確認できます。",
  aborted: "この画面での送信処理を中止しました。",
  busy: "現在の処理が終わるまでお待ちください。",
};
const PREPARING_STATUS = "画像を確認しています…";
const DONE_STATUS = "アップロードが完了しました。AIにはまだ添付されていません。";

type UploadProgress = { readonly kind: "waiting" } | { readonly kind: "sending"; readonly phase: UploadPhase } | { readonly kind: "done" } | { readonly kind: "failed"; readonly failure: UploadFailure };
type PanelState =
  | { readonly kind: "empty"; readonly message: string | null }
  | { readonly kind: "preparing" }
  | { readonly kind: "selected"; readonly sourceName: string; readonly image: PreparedImage; readonly upload: ReturnType<typeof createPngUpload>; readonly progress: UploadProgress };

const EMPTY: PanelState = { kind: "empty", message: null };

const RETRYABLE_FAILURES = {
  failed: true,
  unavailable: true,
  invalid: false,
  unauthorized: false,
  consent_required: false,
  forbidden: false,
  expired: false,
  rejected: false,
  aborted: false,
  busy: false,
} as const satisfies Record<UploadFailure, boolean>;

function retryable(progress: UploadProgress): boolean {
  return progress.kind === "failed" && RETRYABLE_FAILURES[progress.failure];
}

function canSubmit(progress: UploadProgress): boolean {
  return progress.kind === "waiting" || retryable(progress);
}

function statusText(state: PanelState): string {
  if (state.kind === "preparing") return PREPARING_STATUS;
  if (state.kind !== "selected") return "";
  if (state.progress.kind === "sending") return phases[state.progress.phase];
  return state.progress.kind === "done" ? DONE_STATUS : "";
}

function alertText(state: PanelState): string | null {
  if (state.kind === "empty") return state.message;
  return state.kind === "selected" && state.progress.kind === "failed" ? failures[state.progress.failure] : null;
}

export function ImageUploadPanel({ userId, gardenState, onSelectGarden, onRefreshGardens, onSessionRecheck }: {
  readonly userId: string;
  readonly gardenState: Extract<GardenState, { kind: "ready" }>;
  readonly onSelectGarden: (id: string) => void;
  readonly onRefreshGardens: () => void;
  readonly onSessionRecheck: () => void;
}) {
  const [state, setState] = useState<PanelState>(EMPTY);
  const uploads = useAbortScope();
  const preparations = useAbortScope();
  const working = state.kind === "preparing" || (state.kind === "selected" && state.progress.kind === "sending");
  const alert = alertText(state);

  function clear() {
    uploads.abort();
    preparations.abort();
    setState(EMPTY);
  }

  async function choose(file: File) {
    clear();
    const controller = preparations.renew();
    setState({ kind: "preparing" });
    const result = await prepareImageForUpload(file, { decoder: browserImageDecoder, compression: availablePngCompression(), signal: controller.signal })
      .catch(() => null);
    if (preparations.current() !== controller || result === null) return;
    preparations.release(controller);
    setState(result.kind === "ready"
      ? { kind: "selected", sourceName: file.name, image: result, upload: createPngUpload({ file: result.file, userId, organizationId: gardenState.selectedGardenId }), progress: { kind: "waiting" } }
      : { kind: "empty", message: preparationFailures[result.kind] });
  }

  async function submit() {
    if (state.kind !== "selected" || uploads.current() || !canSubmit(state.progress)) return;
    const selected = state;
    const controller = uploads.renew();
    const current = () => uploads.current() === controller && !controller.signal.aborted;
    const progress = (next: UploadProgress) => setState({ ...selected, progress: next });
    progress({ kind: "sending", phase: "checking" });
    const result = await selected.upload.run(controller.signal, (phase) => { if (current()) progress({ kind: "sending", phase }); });
    if (!current()) return;
    uploads.release(controller);
    switch (result.kind) {
      case "ready":
        progress({ kind: "done" });
        return;
      case "unauthorized":
        setState({ kind: "empty", message: failures[result.kind] });
        onSessionRecheck();
        return;
      case "forbidden":
        setState({ kind: "empty", message: failures[result.kind] });
        return;
      case "consent_required":
        progress({ kind: "failed", failure: result.kind });
        onSessionRecheck();
        return;
      case "invalid":
      case "unavailable":
      case "expired":
      case "rejected":
      case "failed":
      case "aborted":
      case "busy":
        progress({ kind: "failed", failure: result.kind });
    }
  }

  return <>
    <GardenSelector state={gardenState}
      onSelect={(id) => { if (id !== gardenState.selectedGardenId) clear(); onSelectGarden(id); }}
      onRetry={() => { clear(); onRefreshGardens(); }} />
    <section className="file-upload-card" aria-labelledby="image-selection-title">
      <h2 id="image-selection-title">1枚の画像を準備する</h2>
      <p id="image-upload-help">カメラで撮った写真（JPEG）かPNG。写真はこの端末でPNGに変換し、長辺{PNG_LONG_EDGE_STEPS[0]}pxまでに縮めてから送ります。選ぶだけでは送信しません。</p>
      <label className="file-upload-label" htmlFor="image-upload-input">写真・画像を選ぶ</label>
      <input id="image-upload-input" type="file" accept="image/jpeg,image/png,.jpg,.jpeg,.png" aria-describedby="image-upload-help image-upload-privacy"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (!file) return;
          void choose(file);
        }} />
      <p id="image-upload-privacy" className="file-upload-note">園児の氏名・顔など、送信してよいか不明な画像は選ばないでください。画像をAIへ送る機能はまだありません。</p>
      {state.kind === "selected" ? <>
        <dl className="file-upload-selection">
          <div><dt>選択した画像</dt><dd>{state.sourceName}</dd></div>
          <div><dt>送る画像</dt><dd>PNG・{state.image.width}×{state.image.height}px</dd></div>
          <div><dt>サイズ</dt><dd>{(state.image.file.size / 1024).toLocaleString("ja-JP", { maximumFractionDigits: 1 })} KiB</dd></div>
        </dl>
        {state.image.converted ? <p className="file-upload-note">PNGに変換しました。撮影した日時や場所などの写真の情報は送りません。</p> : null}
      </> : state.kind === "empty" ? <p className="file-upload-note">画像はまだ選択されていません。</p> : null}
      {alert ? <p className="form-message form-message--error" role="alert">{alert}</p> : null}
      <div role="status" aria-live="polite" className="file-upload-status">{statusText(state)}</div>
      <div className="file-upload-actions">
        <button type="button" onClick={() => { void submit(); }} disabled={state.kind !== "selected" || !canSubmit(state.progress)}>
          {state.kind === "selected" && retryable(state.progress) ? "同じ送信を再試行" : "この園へアップロード"}
        </button>
        <button type="button" className="secondary-button" onClick={clear} disabled={state.kind === "empty"}>
          {working ? "処理を中止して選択を解除" : "選択を解除"}
        </button>
      </div>
      <p className="file-upload-note">園やアカウントを切り替えたり、ページを移動・再読み込みしたりすると、選んだ画像は選び直しになります。選択の解除や送信の中止をしても、途中まで送った分を含め、送信済みの画像は消えません。</p>
      <p className="file-upload-note">アップロードした画像の保持期間は初期化から30日です。この画面では再表示・削除・AIへの添付はできません。</p>
    </section>
  </>;
}
