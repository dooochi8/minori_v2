import { useRef, useState } from "react";
import type { AiRunImageResult } from "../ai-results/model";
import { DownloadMark } from "../download-mark.js";
import { getSameOriginFile } from "../platform/api-client.js";
import { useAbortScope } from "../platform/use-abort-scope.js";
import { useObjectUrls } from "../platform/use-object-urls.js";
import { imageFileUrl } from "./model";
import "./styles.css";

interface SavedImageLoad {
  readonly attempt: number;
  readonly phase: "loading" | "loaded" | "failed";
}

interface SavedImageProps {
  readonly result: AiRunImageResult;
  readonly label?: string;
}

export function ImageGenerationPlaceholder() {
  return <div className="image-generation-frame image-generation-placeholder skeleton skeleton--still-when-reduced" aria-hidden="true" />;
}

export function SavedImageResult({ result, label = "生成した画像" }: SavedImageProps) {
  return <SavedImageView key={result.fileId} result={result} label={label} />;
}

function SavedImageView({ result, label }: SavedImageProps) {
  const [view, setView] = useState<SavedImageLoad>({ attempt: 0, phase: "loading" });
  const [download, setDownload] = useState<"idle" | "downloading" | "done" | "failed">("idle");
  const [saveSequence, setSaveSequence] = useState(0);
  const downloadGateRef = useRef(false);
  const downloads = useAbortScope();
  const objectUrls = useObjectUrls();

  async function downloadImage() {
    if (downloadGateRef.current) return;
    const controller = downloads.renew();
    setDownload("downloading");
    downloadGateRef.current = true;
    try {
      const response = await getSameOriginFile(imageFileUrl(result.fileId, true), controller.signal);
      if (!response.ok || response.headers.get("content-type")?.split(";")[0] !== "image/png" || !response.body) throw new Error("IMAGE_DOWNLOAD_UNAVAILABLE");
      const reader = response.body.getReader();
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      let bytes = 0;
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > 5 * 1024 * 1024) { await reader.cancel(); throw new Error("IMAGE_DOWNLOAD_TOO_LARGE"); }
        chunks.push(new Uint8Array(chunk.value));
      }
      if (bytes !== result.byteLength || controller.signal.aborted) throw new Error("IMAGE_DOWNLOAD_INCOMPLETE");
      const url = objectUrls.replace(new Blob(chunks, { type: "image/png" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "minori-image.png";
      link.click();
      setDownload("done");
      setSaveSequence((sequence) => sequence + 1);
    } catch {
      if (!controller.signal.aborted) setDownload("failed");
    } finally { downloadGateRef.current = false; }
  }

  return (
    <section className="image-generation-result" aria-label={label}>
      {view.phase === "failed" ? (
        <div className="image-generation-result__unavailable" role="status">
          <p>保存画像を読み込めませんでした。接続や表示期限を確認してください。</p>
          <button type="button" onClick={() => setView({ attempt: view.attempt + 1, phase: "loading" })}>画像を再読込</button>
        </div>
      ) : (
        <div className={view.phase === "loading" ? "image-generation-frame skeleton skeleton--still-when-reduced" : "image-generation-frame"}>
          <img key={`${result.fileId}-${view.attempt}`} src={imageFileUrl(result.fileId)} width={result.width} height={result.height} alt={label}
            onLoad={() => setView({ attempt: view.attempt, phase: "loaded" })} onError={() => setView({ attempt: view.attempt, phase: "failed" })} />
        </div>
      )}
      <div className="image-generation-result__actions">
        <button type="button" onClick={() => void downloadImage()} disabled={download === "downloading"}>
          <span className="jelly-row">
            <DownloadMark saveSequence={saveSequence} lastSaveSucceeded={download === "done"} />
            <span>{download === "downloading" ? "ダウンロード中…" : "PNGをダウンロード"}</span>
          </span>
        </button>
        <span>PNG · 1024 × 1024 px</span>
      </div>
      <p className="image-generation-result__status" role="status">
        {download === "failed" ? "ダウンロードできませんでした。接続や表示期限を確認して、もう一度お試しください。" : download === "done" ? "ダウンロードを開始しました。" : download === "downloading" ? "保存画像を取得しています。" : "生成した画像は下書きです。利用前に内容を確認してください。"}
      </p>
    </section>
  );
}
