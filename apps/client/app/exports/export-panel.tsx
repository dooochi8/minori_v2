import { EXPORT_LIMIT_LABEL, EXPORT_MAX_LIVE_JOBS, type ExportFormat, type ExportScope } from "@minori/contracts";
import { useState } from "react";

import { DownloadMark } from "../download-mark";
import { useObjectUrls, type ObjectUrlRegistry } from "../platform/use-object-urls";
import { exportRechecksSession, requestExport, type ExportFailure, type ExportSessionRecheck, type ExportedFile } from "./model";
import "./styles.css";
import { PassingStatus } from "../passing-status";

type Step =
  | Readonly<{ kind: "idle" }>
  | Readonly<{ kind: "exporting" }>
  | Readonly<{ kind: "done"; filename: string }>
  | Readonly<{ kind: "failed"; message: string }>;

const FAILURE_MESSAGES: Readonly<Record<Exclude<ExportFailure, ExportSessionRecheck>, string>> = {
  forbidden: "この園のデータを書き出す権限がありません。",
  too_large: `書き出す量が上限（${EXPORT_LIMIT_LABEL}）を超えているため、作れませんでした。`,
  quota_exceeded: `書き出しは1時間に${EXPORT_MAX_LIVE_JOBS}回までです。時間をおいてもう一度お試しください。`,
  authorization_changed: "所属や権限が変わりました。画面を開き直してください。",
  expired: "書き出しの期限が切れたか、見つかりませんでした。もう一度お試しください。",
  unavailable: "書き出せませんでした。時間をおいてもう一度お試しください。",
};

const FORMAT_ORDER: readonly ExportFormat[] = ["markdown", "json"];

const FORMAT_LABELS: Readonly<Record<ExportFormat, string>> = {
  json: "JSON（ほかのアプリで読み込む）",
  markdown: "Markdown（読みやすい文書）",
};

function save(file: ExportedFile, objectUrls: ObjectUrlRegistry): void {
  const url = objectUrls.replace(file.blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.filename;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
}

export function ExportPanel({ organizationId, scope, title, description, onSessionRecheck }: {
  readonly organizationId: string;
  readonly scope: ExportScope;
  readonly title: string;
  readonly description: string;
  readonly onSessionRecheck: () => void;
}) {
  const [format, setFormat] = useState<ExportFormat>("markdown");
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [saveSequence, setSaveSequence] = useState(0);
  const objectUrls = useObjectUrls();
  const titleId = `export-${scope}-title`;

  async function start() {
    setStep({ kind: "exporting" });
    try {
      const result = await requestExport(organizationId, scope, format, crypto.randomUUID());
      if (result.kind === "ready") {
        save(result.file, objectUrls);
        setStep({ kind: "done", filename: result.file.filename });
        setSaveSequence((sequence) => sequence + 1);
        return;
      }
      if (exportRechecksSession(result.kind)) {
        setStep({ kind: "idle" });
        onSessionRecheck();
        return;
      }
      setStep({ kind: "failed", message: FAILURE_MESSAGES[result.kind] });
    } catch {
      setStep({ kind: "failed", message: FAILURE_MESSAGES.unavailable });
    }
  }

  return (
    <section className="export-panel" aria-labelledby={titleId} aria-busy={step.kind === "exporting"}>
      <h2 id={titleId}>{title}</h2>
      <p className="export-panel__description">{description}</p>
      <fieldset className="export-panel__formats" disabled={step.kind === "exporting"}>
        <legend>ファイルの形式</legend>
        {FORMAT_ORDER.map((value) => (
          <label key={value} className="export-panel__format">
            <input type="radio" name={`export-${scope}-format`} value={value} checked={format === value} onChange={() => setFormat(value)} />
            {FORMAT_LABELS[value]}
          </label>
        ))}
      </fieldset>
      <button className="secondary-button" type="button" disabled={step.kind === "exporting"} onClick={start}>
        <span className="jelly-row">
          <DownloadMark saveSequence={saveSequence} lastSaveSucceeded={step.kind === "done"} />
          <span>{step.kind === "exporting" ? "書き出しています…" : "書き出す"}</span>
        </span>
      </button>
      <p className="export-panel__message" role="status">{step.kind === "done" ? <PassingStatus occurrence={step} passing>{`${step.filename} のダウンロードを始めました。`}</PassingStatus> : ""}</p>
      <div role="alert">{step.kind === "failed" ? <p className="form-message form-message--error">{step.message}</p> : null}</div>
    </section>
  );
}
