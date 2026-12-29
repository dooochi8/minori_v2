import type { TextDraftByFeature, TextFieldFeatureId } from "@minori/contracts";
import { useRef, useState } from "react";

import { useLatest } from "../platform/use-latest.js";
import { textEditorUnsaved, useTextEditorTarget, type TextEditorState, type TextEditorTarget } from "../shared-form/persistent-editor.js";
import type { TextRunState } from "./hooks.js";
import type { TextClient } from "./client.js";
import type { TextRunView } from "./run-view.js";

interface GeneratedArtifact {
  readonly runId: string;
  readonly artifactId: string;
}

function observedArtifact<F extends TextFieldFeatureId>(view: TextRunView<TextDraftByFeature[F]>, state: TextRunState<F>): GeneratedArtifact | null {
  const artifactId = state.kind === "ready" ? state.run.result?.reference : undefined;
  return view.kind === "draft" && artifactId ? { runId: view.runId, artifactId } : null;
}

export function useGeneratedDraftEditor<F extends TextFieldFeatureId>({ client, runId, state }: {
  readonly client: TextClient<F>;
  readonly runId: string | null;
  readonly state: TextRunState<F>;
}, view: TextRunView<TextDraftByFeature[F]>) {
  const [reported, setReported] = useState<TextEditorState<F> | null>(null);
  const latest = useRef<TextEditorState<F> | null>(null);
  const [rememberedArtifact, setRememberedArtifact] = useState<GeneratedArtifact | null>(null);
  const observed = observedArtifact(view, state);
  const artifact = observed !== null && rememberedArtifact?.runId !== observed.runId ? observed : rememberedArtifact;
  if (artifact !== rememberedArtifact) setRememberedArtifact(artifact);
  const target: TextEditorTarget<F> | null = useTextEditorTarget(client, view.kind !== "access_denied" && artifact?.runId === runId ? artifact.artifactId : null);
  const liveTarget = useLatest(target);

  const ready = reported?.target === target && reported?.kind === "ready" ? reported : null;

  function latestReady() {
    const editor = latest.current;
    return editor?.target === liveTarget.current && editor?.kind === "ready" ? editor : null;
  }

  return {
    target,
    ready: ready !== null,
    idle: ready !== null && ready.operation === null,
    operating: ready !== null && ready.operation !== null,
    unsaved: textEditorUnsaved(reported, target),

    isOperating() {
      const editor = latestReady();
      return editor !== null && editor.operation !== null;
    },

    idleDraft(): Readonly<TextDraftByFeature[F]> | null {
      const editor = latestReady();
      return editor !== null && editor.operation === null ? editor.value : null;
    },

    report(editor: TextEditorState<F>): boolean {
      if (editor.target !== target) return false;
      latest.current = editor;
      setReported(editor);
      return true;
    },

    reset() {
      latest.current = null;
      setReported(null);
      setRememberedArtifact(null);
    },
  };
}
