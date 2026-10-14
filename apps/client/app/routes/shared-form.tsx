import { useCallback, useRef, useState } from "react";
import { Link } from "react-router";

import { SharedForm } from "../shared-form/components";
import { presentWithheldPartial, type SharedFormOutcome } from "../shared-form/model";
import "../shared-form/styles.css";

const SAMPLES = [
  { id: "completed", label: "下書き" },
  { id: "empty", label: "空の結果" },
  { id: "refused", label: "拒否" },
  { id: "failed", label: "失敗" },
] as const;

type SampleId = (typeof SAMPLES)[number]["id"];

function sampleOutcome(sample: SampleId): SharedFormOutcome {
  if (sample === "completed") return { kind: "completed", draft: "合成の下書きです。送信はしません。" };
  if (sample === "empty") return { kind: "empty" };
  if (sample === "refused") return { kind: "refused", code: "policy_refusal" };
  return { kind: "failed" };
}

export function meta() {
  return [
    { title: "共通フォーム | minori" },
    { name: "description", content: "フォーム型AIの共通画面。実行と送信はしません。" },
  ];
}

export default function SharedFormRoute() {
  const [sample, setSample] = useState<SampleId>("completed");
  const [showWithheld, setShowWithheld] = useState(false);
  const generation = useRef(0);
  const withheld = presentWithheldPartial();
  const onRun = useCallback(async () => {
    await new Promise((resolve) => {
      window.setTimeout(resolve, 280);
    });
    if (sample !== "completed") return sampleOutcome(sample);
    generation.current += 1;
    const turn = generation.current;
    return {
      kind: "completed" as const,
      draft: turn === 1
        ? "合成の下書きです。送信はしません。"
        : `再生成の原文です。${turn}回目。送信はしません。`,
    };
  }, [sample]);

  return (
    <main className="shared-form-page">
      <Link className="shared-form-back" to="/">ホームへ</Link>
      <p className="eyebrow">SHARED FORM</p>
      <h1>フォームの共通画面</h1>
      <p>入力、個人情報の確認、実行中、下書きを同じ部品で示します。版と共有はこの画面の中だけに残し、サーバへは保存しません。送信はしません。</p>
      <fieldset className="shared-form-samples">
        <legend>画面確認用の合成結果</legend>
        {SAMPLES.map((item) => (
          <label key={item.id}>
            <input
              type="radio"
              name="shared-form-sample"
              value={item.id}
              checked={sample === item.id}
              onChange={() => setSample(item.id)}
            />
            {item.label}
          </label>
        ))}
      </fieldset>
      <SharedForm privacyNoticeRequired onRun={onRun} />
      <button type="button" className="secondary-button" onClick={() => setShowWithheld(true)}>途中結果は表示しない</button>
      {showWithheld ? (
        <section className="shared-form-panel shared-form-panel--withheld" role="status" aria-labelledby="shared-form-withheld">
          <h2 id="shared-form-withheld">{withheld.title}</h2>
          <p>{withheld.detail}</p>
        </section>
      ) : null}
    </main>
  );
}
