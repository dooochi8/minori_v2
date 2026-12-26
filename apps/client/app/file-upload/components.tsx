import { useState } from "react";
import { GardenSelector } from "../garden-selector";
import type { GardenState } from "../garden-model";
import { useAbortScope } from "../platform/use-abort-scope.js";
import { createPngUpload, type UploadFailure, type UploadPhase } from "./model";
import { browserImageDecoder } from "./browser-image-decoder";
import { availableDeflate } from "./png-encoder";
import { PNG_LONG_EDGE_STEPS, prepareImageForUpload, type PrepareFailure } from "./prepare-image";

const phases: Record<UploadPhase, string> = {
  checking: "現在の本人と園を確認しています…",
  initializing: "アップロードの準備をしています…",
  uploading: "画像を送信しています…",
  verifying: "送信した画像を確認しています…",
};
const preparationFailures: Record<PrepareFailure, string> = {
  empty: "空の画像は選べません。別の画像を選んでください。",
  source_too_large: "30 MiBを超える画像は選べません。別の画像を選んでください。",
  unsupported_type: "写真（JPEG）かPNGの画像を選んでください。",
  invalid_name: "画像のファイル名を短くし、前後の空白を除いてください。",
  unsupported_device: "この端末では写真をPNGに変換できません。端末のOSを新しくするか、PNGの画像を選んでください。",
  unreadable: "この画像を読み込めませんでした。別の写真かPNGの画像を選んでください。",
};
const failures: Record<UploadFailure, string> = {
  invalid: "画像または応答を確認できません。選び直してください。",
  unauthorized: "ログイン状態が変わりました。本人確認後に選び直してください。",
  forbidden: "この園で画像を利用する権限を確認できません。園と所属を確認してください。",
  unavailable: "画像アップロードは接続準備中、または一時的に利用できません。完了していません。",
  expired: "送信期限が切れました。画像を選び直し、新しいアップロードを開始してください。",
  rejected: "送った画像を確認できませんでした。別の写真かPNGの画像を選び直してください。",
  failed: "完了を確認できませんでした。「同じ送信を再試行」で続きを確認できます。",
  aborted: "この画面での送信処理を中止しました。",
  busy: "現在の処理が終わるまでお待ちください。",
};

export function ImageUploadPanel({ userId, gardenState, onSelectGarden, onRefreshGardens, onUnauthorized }: {
  readonly userId: string;
  readonly gardenState: Extract<GardenState, { kind: "ready" }>;
  readonly onSelectGarden: (id: string) => void;
  readonly onRefreshGardens: () => void;
  readonly onUnauthorized: () => void;
}) {
  const [selection, setSelection] = useState<{ name: string; size: number; width: number; height: number; converted: boolean; upload: ReturnType<typeof createPngUpload> } | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [state, setState] = useState<"idle" | "ready" | UploadPhase>("idle");
  const [failure, setFailure] = useState<UploadFailure | null>(null);
  const [selectionError, setSelectionError] = useState("");
  const uploads = useAbortScope();
  const preparations = useAbortScope();
  const busy = state !== "idle" && state !== "ready";
  const retryAllowed = failure === "failed" || failure === "unavailable";

  function clear() {
    uploads.abort();
    preparations.abort();
    setPreparing(false);
    setSelection(null);
    setState("idle");
    setFailure(null);
    setSelectionError("");
  }

  async function choose(file: File) {
    clear();
    const controller = preparations.renew();
    setPreparing(true);
    const result = await prepareImageForUpload(file, { decoder: browserImageDecoder(), deflate: availableDeflate(), signal: controller.signal })
      .catch(() => null);
    if (preparations.current() !== controller || controller.signal.aborted) return;
    preparations.release(controller);
    setPreparing(false);
    if (result === null) { setSelectionError(preparationFailures.unreadable); return; }
    if (result.kind !== "ready") { setSelectionError(preparationFailures[result.kind]); return; }
    setSelection({
      name: file.name, size: result.file.size, width: result.width, height: result.height, converted: result.converted,
      upload: createPngUpload({ file: result.file, userId, organizationId: gardenState.selectedGardenId }),
    });
  }

  async function submit() {
    if (!selection || uploads.current() || state === "ready" || (failure !== null && !retryAllowed)) return;
    const controller = uploads.renew();
    const current = () => uploads.current() === controller && !controller.signal.aborted;
    setFailure(null);
    setState("checking");
    const result = await selection.upload.run(controller.signal, (phase) => { if (current()) setState(phase); });
    if (!current()) return;
    uploads.release(controller);
    if (result.kind === "ready") {
      setState("ready");
    } else {
      setState("idle");
      setFailure(result.kind);
      if (result.kind === "unauthorized" || result.kind === "forbidden") setSelection(null);
      if (result.kind === "unauthorized") onUnauthorized();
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
      {selection ? <>
        <dl className="file-upload-selection">
          <div><dt>選択した画像</dt><dd>{selection.name}</dd></div>
          <div><dt>送る画像</dt><dd>PNG・{selection.width}×{selection.height}px</dd></div>
          <div><dt>サイズ</dt><dd>{(selection.size / 1024).toLocaleString("ja-JP", { maximumFractionDigits: 1 })} KiB</dd></div>
        </dl>
        {selection.converted ? <p className="file-upload-note">PNGに変換しました。撮影した日時や場所などの写真の情報は送りません。</p> : null}
      </> : preparing ? null : <p className="file-upload-note">画像はまだ選択されていません。</p>}
      {selectionError ? <p className="form-message form-message--error" role="alert">{selectionError}</p> : null}
      {failure ? <p className="form-message form-message--error" role="alert">{failures[failure]}</p> : null}
      <div role="status" aria-live="polite" className="file-upload-status">
        {preparing ? "写真をPNGに変換しています…" : busy ? phases[state as UploadPhase] : state === "ready" ? "アップロードが完了しました。AIにはまだ添付されていません。" : ""}
      </div>
      <div className="file-upload-actions">
        <button type="button" onClick={() => { void submit(); }} disabled={!selection || preparing || busy || state === "ready" || (failure !== null && !retryAllowed)}>
          {retryAllowed ? "同じ送信を再試行" : "この園へアップロード"}
        </button>
        <button type="button" className="secondary-button" onClick={clear} disabled={!selection && !busy && !preparing}>
          {busy || preparing ? "処理を中止して選択を解除" : "選択を解除"}
        </button>
      </div>
      <p className="file-upload-note">園やアカウントを切り替えたり、ページを移動・再読み込みしたりすると、選んだ画像は選び直しになります。選択の解除や送信の中止をしても、途中まで送った分を含め、送信済みの画像は消えません。</p>
      <p className="file-upload-note">アップロードした画像の保持期間は初期化から30日です。この画面では再表示・削除・AIへの添付はできません。</p>
    </section>
  </>;
}
