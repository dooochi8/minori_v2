import { parseGekiOutput, type GekiDraft } from "@minori/contracts";

import type { TextRunState } from "../text-generation/hooks.js";
import { textRunView, type TextRunCopy, type TextRunView } from "../text-generation/run-view.js";
import type { GekiInputDraft } from "./phases.js";

const gekiRunCopy: TextRunCopy = {
  checking: "劇脚本の実行状況を確認しています…",
  running: "劇脚本を生成しています…",
  otherFeature: "劇脚本の実行結果ではありません。",
  empty: "台本が空でした。テーマや人数を確認してください。",
  refused: "この入力では台本を生成できませんでした。テーマや補足を見直してください。",
  failed: "台本の生成に失敗しました。時間をおいて再生成してください。",
  cancelled: "台本の生成は取り消されました。",
  draft: "AIの下書きを取得しました。配役と台本を確認して編集してください。",
  unreadableDraft: "台本の項目を確認できませんでした。本文を推測して取り込むことはできません。",
  unknownEnding: "台本の結果を確認できませんでした。",
};

export function gekiRunView(state: TextRunState<"geki">): TextRunView<GekiDraft> {
  return textRunView(state, {
    featureId: "geki",
    copy: gekiRunCopy,
    readDraft: (content) => {
      const output = parseGekiOutput(content);
      return output.kind === "draft" ? output.draft : null;
    },
  });
}

export function gekiHasUnsavedWork(input: GekiInputDraft, editorDirty: boolean, launching: boolean): boolean {
  return launching || editorDirty || Object.values(input).some((value) => value.length > 0);
}
