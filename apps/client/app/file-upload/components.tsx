import { useEffect, useRef, useState } from "react";
import { GardenSelector } from "../garden-selector";
import type { GardenState } from "../garden-model";
import { createPngUpload, pngSelectionError, type UploadFailure, type UploadPhase } from "./model";

const phases: Record<UploadPhase, string> = {
  checking: "現在の本人と園を確認しています…",
  initializing: "アップロードの準備をしています…",
  uploading: "画像を送信しています…",
  verifying: "送信した画像をサーバーで検証しています…",
};
const failures: Record<UploadFailure, string> = {
  invalid: "画像または応答を確認できません。選び直してください。",
  unauthorized: "ログイン状態が変わりました。本人確認後に選び直してください。",
  forbidden: "この園で画像を利用する権限を確認できません。園と所属を確認してください。",
  unavailable: "画像アップロードは接続準備中、または一時的に利用できません。完了していません。",
  expired: "送信期限が切れました。画像を選び直し、新しいアップロードを開始してください。",
  rejected: "この画像形式は現在利用できません。一部のPNG（8-bit RGBA・非インターレース）のみ対応しています。",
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
  const [selection, setSelection] = useState<{ name: string; size: number; upload: ReturnType<typeof createPngUpload> } | null>(null);
  const [state, setState] = useState<"idle" | "ready" | UploadPhase>("idle");
  const [failure, setFailure] = useState<UploadFailure | null>(null);
  const [selectionError, setSelectionError] = useState("");
  const controllerRef = useRef<AbortController | null>(null);
  const attemptRef = useRef(0);
  const busy = state !== "idle" && state !== "ready";
  const retryAllowed = failure === "failed" || failure === "unavailable";

  useEffect(() => () => {
    attemptRef.current += 1;
    controllerRef.current?.abort();
  }, []);

  function clear() {
    attemptRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
    setSelection(null);
    setState("idle");
    setFailure(null);
    setSelectionError("");
  }

  async function submit() {
    if (!selection || controllerRef.current || state === "ready" || (failure !== null && !retryAllowed)) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    const attempt = ++attemptRef.current;
    const current = () => attemptRef.current === attempt && !controller.signal.aborted;
    setFailure(null);
    setState("checking");
    const result = await selection.upload.run(controller.signal, (phase) => { if (current()) setState(phase); });
    if (!current()) return;
    controllerRef.current = null;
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
      <p id="image-upload-help">PNG・5 MiBまで。選ぶだけでは送信しません。現在は一部のPNG形式のみ対応しています。</p>
      <label className="file-upload-label" htmlFor="image-upload-input">PNG画像を選ぶ</label>
      <input id="image-upload-input" type="file" accept="image/png,.png" aria-describedby="image-upload-help image-upload-privacy"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (!file) return;
          clear();
          const error = pngSelectionError(file);
          if (error) { setSelectionError(error); return; }
          setSelection({ name: file.name, size: file.size, upload: createPngUpload({ file, userId, organizationId: gardenState.selectedGardenId }) });
        }} />
      <p id="image-upload-privacy" className="file-upload-note">園児の氏名・顔など、送信してよいか不明な画像は選ばないでください。画像をAIへ送る機能はまだありません。</p>
      {selection ? <dl className="file-upload-selection">
        <div><dt>選択した画像</dt><dd>{selection.name}</dd></div>
        <div><dt>サイズ</dt><dd>{(selection.size / 1024).toLocaleString("ja-JP", { maximumFractionDigits: 1 })} KiB</dd></div>
      </dl> : <p className="file-upload-note">画像はまだ選択されていません。</p>}
      {selectionError ? <p className="form-message form-message--error" role="alert">{selectionError}</p> : null}
      {failure ? <p className="form-message form-message--error" role="alert">{failures[failure]}</p> : null}
      <div role="status" aria-live="polite" className="file-upload-status">
        {busy ? phases[state as UploadPhase] : state === "ready" ? "アップロードとサーバー検証が完了しました。AIにはまだ添付されていません。" : ""}
      </div>
      <div className="file-upload-actions">
        <button type="button" onClick={() => { void submit(); }} disabled={!selection || busy || state === "ready" || (failure !== null && !retryAllowed)}>
          {retryAllowed ? "同じ送信を再試行" : "この園へアップロード"}
        </button>
        <button type="button" className="secondary-button" onClick={clear} disabled={!selection && !busy}>
          {busy ? "処理を中止して選択を解除" : "選択を解除"}
        </button>
      </div>
      <p className="file-upload-note">選択・送信情報はこの画面のメモリだけに保持します。園・アカウント・ページの切替や再読込で失われます。解除・中止は、すでにサーバーへ届いた画像の削除ではありません。</p>
      <p className="file-upload-note">アップロードした画像の保持期間は初期化から30日です。この画面では再表示・削除・AIへの添付はできません。</p>
    </section>
  </>;
}
