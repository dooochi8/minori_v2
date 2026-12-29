import { useState } from "react";

import { createMailCopyController, type MailCopyOutcome } from "../mail-compose/model.js";
import { useUnmount } from "../platform/use-unmount.js";

export type TextCopyState<Field extends string> = MailCopyOutcome & { readonly field: Field };

export function textCopyMessage(state: MailCopyOutcome, label: string): string {
  switch (state.kind) {
    case "success":
      return `${label}をコピーしました。`;
    case "empty":
      return `${label}にコピーする内容がありません。`;
    case "unsupported":
      return "このブラウザではコピー機能を利用できません。内容を選択してコピーしてください。";
    case "failed":
      return "コピーできませんでした。ブラウザの権限を確認してください。";
  }
}

export function useDraftCopy<Field extends string>() {
  const [controller] = useState(createMailCopyController);
  const [state, setState] = useState<TextCopyState<Field> | null>(null);
  useUnmount(() => controller.invalidate());

  return {
    state,
    abandon: controller.invalidate,
    clear() {
      controller.invalidate();
      setState(null);
    },
    async copy(field: Field, value: string) {
      setState(null);
      const writer = typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function"
        ? (text: string) => navigator.clipboard.writeText(text)
        : undefined;
      const request = controller.copy(value, writer);
      const outcome = await request.promise;
      if (controller.isCurrent(request.attempt)) setState({ field, kind: outcome.kind });
    },
  };
}
