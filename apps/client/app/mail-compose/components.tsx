import { useCallback, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { RefusedRunGuide, TextRecoveryGuide } from "../acceptance-recovery/guide.js";
import { AcceptanceReleaseDialog } from "../acceptance-recovery/release-dialog.js";
import { textRefusedRun } from "../acceptance-recovery/table.js";
import { useAcceptanceRelease } from "../acceptance-recovery/use-release.js";
import { useStartOver } from "../acceptance-recovery/use-start-over.js";
import { useFocusOnChange } from "../platform/use-focus-on-change.js";
import { useHandlerState } from "../platform/use-handler-state.js";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { useLatest } from "../platform/use-latest.js";
import { useModalDialog } from "../platform/use-modal-dialog.js";
import { useUnmount } from "../platform/use-unmount.js";
import { usePageParams } from "../platform/use-page-params.js";
import { decodeTextDraft, mailInputToWire, parseMailInput, type MailInputField } from "@minori/contracts";

import { textSuspensionMessage, useTextGeneration } from "../text-generation/hooks";
import { TextClientError } from "../text-generation/client";
import { TERMS_CONSENT_REQUIRED_RELOAD_MESSAGE } from "../consent/required-copy.js";
import { mailGenerationNotice, mailKeptEditsLead, mailUnavailableButton } from "./copy";
import { TEXT_RETRY_STORAGE_BLOCKED, textUnavailableCopy } from "../text-generation/copy";
import { TextRequestRejectionRegion } from "../text-generation/request-rejection";
import { attachMailSource, createMailManualEdit, mailAccessLost, mailCopyRevokes, editMailManualField, mailManualEditor, mailSubmissionChangesNotice, mailRunLocation, mailSourceLocation, observeMailRun, mailKeptEditTargets, rememberMailArtifact, type MailArtifact, type MailKeptEditTargets } from "./generation-model";
import { PersistentTextEditor, textEditorOperating, textEditorUnsaved, useTextEditorTarget, type TextEditorState } from "../shared-form/persistent-editor";
import { manualKeptInDraft, useGeneratedMaterials } from "../shared-form/generated-materials";
import { mailEditorCanSwitch, mailEditorSeed, mailEditorNeedsSave, mailAcceptanceNavigation, reconcileMailAttempt, type MailGenerationAttempt } from "./editor-handoff";
import { MailRunNotice } from "./generation-notice";
import { MailGeneratedSource } from "./generated-source";

import { useAiRunDetail, type AiRunPageError } from "../ai-results/hooks";
import { GardenGenerationBlock } from "../generation-block/garden-block";
import { GardenSelector } from "../garden-selector";
import { gardenFeatureStop, selectedGarden, type GardenRecheck, type GardenState } from "../garden-model";
import { PRIVACY_CHECK_DOES_NOT_GENERATE } from "../privacy-hints";
import { ComposeCardHeading, ComposeConfirmedCard, ComposeInputCard, ComposeSubmitCard } from "../compose-card";
import { ComposePrivacyCheck } from "../compose-privacy-check";
import { composeInputEditor, type ComposeScreenField } from "../compose-check";
import { useComposeCheckFocus } from "../compose-check-focus";
import { ComposeField } from "../compose-field";
import { createTextInputCheck } from "../text-generation/input-check";
import { createMailCopyController } from "./model";
import { mailLeaveDialogCopy, useMailNavigationGuard } from "./navigation-guard";
import { ComposeLeaveDialog } from "../compose-leave-guard";
import { CopyLabel } from "../copy-label.js";
import { GenerationProgress } from "../generation-progress.js";
import { mailWire, reduceMailCheck, type MailCheckState } from "./phases";
import { ComposeCopyStatus } from "../compose-copy-status";

const MAIL_FIELD_IDS: Readonly<Record<ComposeScreenField<MailInputField>, string>> = {
  original_email: "mail-original-email",
  reply_points: "mail-reply-points",
  tone: "mail-tone",
  language: "mail-language",
};

const MAIL_DRAFT_FIELDS: readonly ("subject" | "body")[] = ["subject", "body"];

export const MAIL_TONE_OPTIONS = [
  { value: "", label: "選択してください（任意）" },
  { value: "ビジネス（敬語）", label: "ビジネス（敬語）" },
  { value: "カジュアル", label: "カジュアル" },
  { value: "フレンドリー", label: "フレンドリー" },
  { value: "謝罪", label: "謝罪" },
  { value: "お礼", label: "お礼" },
  { value: "最高敬語", label: "最高敬語" },
] as const;

export const MAIL_LANGUAGE_OPTIONS = [
  { value: "", label: "選択してください（任意）" },
  { value: "日本語", label: "日本語" },
  { value: "英語", label: "英語" },
  { value: "中国語（簡体字）", label: "中国語（簡体字）" },
  { value: "中国語（繁体字）", label: "中国語（繁体字）" },
] as const;

type CopyField = "subject" | "body";
type CopyState =
  | Readonly<{ field: CopyField; kind: "success" }>
  | Readonly<{ field: CopyField; kind: "empty" | "unsupported" | "failed" }>
  | Readonly<{ field: "body"; kind: "source_attached" }>;

function copyStateMessage(state: CopyState | null): string | null {
  if (state === null) return null;
  if (state.kind === "success") return `${state.field === "subject" ? "件名" : "本文"}をコピーしました。`;
  if (state.kind === "empty") return `${state.field === "subject" ? "件名" : "本文"}にコピーする内容がありません。`;
  if (state.kind === "unsupported") return "このブラウザではコピー機能を利用できません。内容を選択してコピーしてください。";
  if (state.kind === "failed") return "コピーできませんでした。ブラウザの権限を確認してください。";
  return "確認済みの元出力を本文欄へ入れました。件名と本文の境界は推測していません。";
}

function sourceErrorMessage(reason: AiRunPageError): string {
  switch (reason) {
    case "unauthorized":
      return "ログインの有効期限が切れたため、元の結果を確認できません。";
    case "consent_required":
      return TERMS_CONSENT_REQUIRED_RELOAD_MESSAGE;
    case "forbidden":
    case "identity_mismatch":
      return "現在の本人・園の範囲では元の結果を確認できません。";
    case "not_found":
      return "元のAI結果が見つかりません。履歴から選び直してください。";
    case "identity_unavailable":
    case "unavailable":
    case "invalid":
      return "元のAI結果を確認できません。接続を確認して、もう一度お試しください。";
  }
}

function MailSourcePanel({
  enabled,
  runId,
  organizationId,
  userId,
  onUnauthorized,
  onIdentityMismatch,
  canUseSource,
  onUseSource,
}: {
  readonly enabled: boolean;
  readonly runId: string;
  readonly organizationId: string;
  readonly userId: string;
  readonly onUnauthorized?: () => void;
  readonly onIdentityMismatch: () => void;
  readonly canUseSource: boolean;
  readonly onUseSource: (content: string) => void;
}) {
  const [sourceParams] = usePageParams();
  const detail = useAiRunDetail({
    enabled,
    runId,
    organizationId,
    userId,
    ...(onUnauthorized ? { onUnauthorized } : {}),
  });
  const identityMismatched = detail.state.kind === "error" && detail.state.reason === "identity_mismatch";
  useKeyedSubscription(identityMismatched ? "mismatched" : "matched", () => { if (identityMismatched) onIdentityMismatch(); });

  if (!enabled) {
    return (
      <section className="compose-source compose-source--notice" aria-live="polite">
        <h2>元の結果は現在の園では表示しません</h2>
        <p>元の園を上の「所属する園」から選ぶと、本人の確認済み結果だけを再取得します。園を切り替えた本文はこの画面へ持ち込みません。</p>
      </section>
    );
  }

  if (detail.state.kind === "loading") {
    return (
      <section className="compose-source compose-source--notice" role="status" aria-live="polite">
        <h2>元のAI結果を確認しています…</h2>
      </section>
    );
  }

  if (detail.state.kind === "error") {
    return (
      <section className="compose-source compose-source--notice compose-source--error" role="alert">
        <h2>元のAI結果を表示できません</h2>
        <p>{sourceErrorMessage(detail.state.reason)}</p>
        {detail.state.reason !== "not_found" ? (
          <button className="compose-secondary" type="button" onClick={detail.refresh}>
            元の結果を再取得する
          </button>
        ) : null}
      </section>
    );
  }

  const run = detail.state.run;
  const source = run.result;
  const structured = source != null && source.kind !== "image" ? decodeTextDraft("mail", source.content) : null;
  const confirmed = structured !== null ? run.outcome?.kind === "completed" && ["settled", "reconciliation_pending"].includes(run.settlementStatus) : run.settlementStatus === "settled";
  if (run.featureId !== "mail" || run.status !== "succeeded" || !confirmed || source === null || source.kind === "image") {
    return (
      <section className="compose-source compose-source--notice compose-source--error" role="alert">
        <h2>編集できる確定メール結果ではありません</h2>
        <p>本人・現在の園に紐づく、確定したメール結果だけを編集元として扱います。</p>
      </section>
    );
  }

  return (
    <section className="compose-source" aria-labelledby="mail-source-title">
      <div className="compose-source__heading">
        <div>
          <h2 id="mail-source-title">確認済みの元出力</h2>
        </div>
        <span>{source.reference}</span>
      </div>
      {structured !== null ? <>
        <p className="compose-source__note">件名と本文が分かれた結果です。本人と園を再確認して、保存した下書きを開きます。</p>
        <h3>件名</h3><pre>{structured.subject}</pre><h3>本文</h3><pre>{structured.body}</pre>
        <Link className="compose-secondary" to={mailSourceLocation(sourceParams.toString(), runId, organizationId)}>件名と本文の下書きを開く</Link>
      </> : <>
        <p className="compose-source__note">元出力は変更せず、本文全体を明示操作で編集欄へ入れられます。件名と本文の分割は行いません。</p>
        <pre>{source.content}</pre>
        {!canUseSource ? <p className="compose-source__warning" role="status">本文に編集内容があるため、元出力で上書きしません。本文を空にすると入れられます。</p> : null}
        <button className="compose-secondary" type="button" disabled={!canUseSource} onClick={() => onUseSource(source.content)}>元出力を本文欄へ入れる</button>
      </>}
    </section>
  );
}

export function MailComposeForm({
  sourceRunId,
  sourceOrganizationId,
  sourceScopeReady,
  userId,
  onUnauthorized,
  gardenState,
  onSelectGarden,
  onRefreshGardens,
  onRecheckGardens,
}: {
  readonly sourceRunId: string;
  readonly sourceOrganizationId: string;
  readonly sourceScopeReady: boolean;
  readonly userId: string;
  readonly onUnauthorized?: () => void;
  readonly gardenState: Extract<GardenState, { readonly kind: "ready" }>;
  readonly onSelectGarden: (gardenId: string) => void;
  readonly onRefreshGardens: () => void;
  readonly onRecheckGardens: () => Promise<GardenRecheck>;
}) {
  const [originalEmail, setOriginalEmail] = useState("");
  const [replyPoints, setReplyPoints] = useState("");
  const [tone, setTone] = useState("");
  const [language, setLanguage] = useState("");
  const [manualEdit, setManualEdit] = useState(createMailManualEdit);
  const [manualOpen, setManualOpen] = useState(false);
  const latestManualEdit = useLatest(manualEdit);
  const [submissionMessage, setSubmissionMessage] = useState<string | null>(null);
  const [artifacts, setArtifacts] = useState<readonly MailArtifact[]>([]);
  const [copyState, setCopyState] = useState<{ scope: string; value: CopyState } | null>(null);
  const [revokedView, setRevokedView] = useState<{ readonly runId: string | null } | null>(null);
  const [sourceRefused, setSourceRefused] = useState(false);
  const [chooseInheritance, setChooseInheritance] = useState(false);
  const [editorState, setEditorState] = useState<TextEditorState<"mail"> | null>(null);
  const editorStateRef = useRef<TextEditorState<"mail"> | null>(null);
  const [editorNeedsSave, setEditorNeedsSave] = useState(false);
  const editorNeedsSaveRef = useRef(false);
  const generationAttempt = useHandlerState<MailGenerationAttempt | null>(null);
  const setGenerationAttempt = generationAttempt.set;
  const requestPending = useRef(false);
  const revealNoticeAfterRequest = useRef(false);
  const noticeRegion = useRef<HTMLElement>(null);
  const [recoveryPending, setRecoveryPending] = useState(false);
  const [searchParams] = usePageParams();
  const openedRunId = searchParams.get("runId");
  const accessRevoked = revokedView !== null && revokedView.runId === openedRunId;
  if (revokedView !== null && !accessRevoked) setRevokedView(null);
  const [check, setCheck] = useState<MailCheckState>(createTextInputCheck);
  const { inputField, privacyTitleRef, confirmedTitleRef, backToInput } = useComposeCheckFocus(check, {
    fieldIds: MAIL_FIELD_IDS,
    firstField: "original_email",
    back: () => setCheck((current) => reduceMailCheck(current, { type: "back" })),
  });
  const copyControllerRef = useRef<ReturnType<typeof createMailCopyController> | null>(null);
  const copyAbortRef = useRef<AbortController | null>(null);
  const eraseAndClose = useCallback(() => {
    copyAbortRef.current?.abort();
    copyControllerRef.current?.invalidate();
    setGenerationAttempt(null); requestPending.current = false; editorStateRef.current = null;
    setEditorState(null); setChooseInheritance(false);
    editorNeedsSaveRef.current = false; setEditorNeedsSave(false);
    setRevokedView({ runId: openedRunId });
    setManualEdit(createMailManualEdit()); setManualOpen(false); setArtifacts([]);
    setOriginalEmail(""); setReplyPoints(""); setTone(""); setLanguage("");
    setCheck(createTextInputCheck()); setCopyState(null);
  }, [openedRunId, setGenerationAttempt]);
  const revoke = useCallback(() => {
    eraseAndClose();
    onUnauthorized?.();
  }, [eraseAndClose, onUnauthorized]);
  const generation = useTextGeneration({ featureId: "mail", organizationId: gardenState.selectedGardenId, gardenStop: gardenFeatureStop(selectedGarden(gardenState), "mail"), onGardenStopped: onRecheckGardens, userId, onUnauthorized: revoke,
    onRunError: (reason) => { if (textRefusedRun("mail", reason) === "erase_and_close") eraseAndClose(); } });
  const observation = useMemo(() => observeMailRun(generation.state, generation.runId), [generation.state, generation.runId]);
  const release = useAcceptanceRelease("mail", generation, { noticeRef: noticeRegion });
  useFocusOnChange(observation.kind, () => {
    if (!revealNoticeAfterRequest.current) return null;
    const notice = mailGenerationNotice(observation);
    if (notice === null) {
      revealNoticeAfterRequest.current = false;
      return null;
    }
    if (!notice.needsAttention) return null;
    revealNoticeAfterRequest.current = false;
    return observation.kind === "acceptance_unknown" ? null : noticeRegion.current;
  });
  const attempt = reconcileMailAttempt(generationAttempt.value, generation.client, generation.runId, generation.state, observation.kind);
  if (attempt !== generationAttempt.value) generationAttempt.adjustDuringRender(attempt);
  const attemptOwnsSelection = attempt !== null;
  const pinnedSource = attemptOwnsSelection ? attempt?.source : null;
  const editorTarget = useTextEditorTarget(generation.client, !accessRevoked
    ? observation.kind === "completed" ? observation.reference : pinnedSource?.artifactId ?? null : null);
  const activeTarget = useLatest(editorTarget);
  const readyEditor = editorState?.kind === "ready" && editorState.target === editorTarget ? editorState : null;
  const seed = useMemo(() => editorTarget && observation.kind === "completed"
    ? mailEditorSeed(attempt, generation.state, editorTarget) : undefined, [editorTarget, observation, generation.state, attempt]);
  const editorOperationPending = editorTarget !== null && (editorState?.target !== editorTarget || editorState.kind === "loading" || textEditorOperating(editorState, editorTarget));
  const editorCanSwitch = editorTarget === null || mailEditorCanSwitch(editorState, editorTarget, editorNeedsSave);
  const submission = generation.state.kind === "idle" || generation.state.kind === "ready" ? generation.state.submission : undefined;
  const manualActive = (attemptOwnsSelection && attempt?.source === null && observation.kind !== "completed") || observation.kind === "manual" || (generation.runId === null && observation.kind === "error" &&
    !mailAccessLost(observation.reason));
  const { subject, body } = manualEdit.draft;
  const visibleArtifacts = rememberMailArtifact(artifacts, observation);
  if (visibleArtifacts !== artifacts) setArtifacts(visibleArtifacts);
  const copyScope = JSON.stringify([generation.runId, observation.kind, manualEdit.revision]);
  const latestCopyScope = useLatest(accessRevoked ? "" : copyScope);
  const hasSource = !sourceRefused && sourceRunId.length > 0 && sourceOrganizationId.length > 0;
  const terminalRun = generation.state.kind === "ready" && ["succeeded", "failed", "cancelled"].includes(generation.state.run.status) && generation.state.run.outcome !== null;
  const canGenerate = !accessRevoked && generation.available && !generation.busy && check.phase === "confirmed" &&
    observation.kind !== "acceptance_unknown" && observation.kind !== "settlement_unknown" && (!hasSource || sourceScopeReady) &&
    ((generation.runId === null && generation.state.kind === "idle") || terminalRun) &&
    (observation.kind !== "completed" || mailEditorCanSwitch(readyEditor, editorTarget, editorNeedsSave));
  const manualHasContent = subject.length > 0 || body.length > 0;
  const keptEditTargets = mailKeptEditTargets(visibleArtifacts, generation.runId, !manualActive && manualHasContent);
  const refusedRun = generation.runId !== null && !manualHasContent && observation.kind === "error" ? textRefusedRun("mail", observation.reason) : null;
  const startOver = useStartOver({ ready: !accessRevoked && refusedRun === null, firstFieldId: MAIL_FIELD_IDS.original_email, startOver: () => { if (openedRunId === null) setRevokedView(null); generation.startOver(); } });
  const manualEditor = mailManualEditor({ active: manualActive, open: manualOpen, hasContent: manualHasContent });
  const manualHint = manualEditor.visible ? "件名と本文は下の編集欄で入力できます。" : "件名と本文は下の「件名と本文を自分で書く」から入力できます。";

  const materials = useGeneratedMaterials({ originalEmail, replyPoints, tone, language });
  const savedDraftRunId = observation.kind === "completed" && editorTarget !== null && editorCanSwitch ? observation.runId : null;
  const savedDraft = savedDraftRunId !== null ? readyEditor?.value ?? null : null;

  const navigation = useMailNavigationGuard({
    hasUnsavedWork: !editorCanSwitch || materials.differFromSavedDraft(savedDraftRunId) || !manualKeptInDraft({ subject, body }, savedDraft, MAIL_DRAFT_FIELDS),
    selectedGardenId: gardenState.selectedGardenId,
    hasUnsavedDraft: () => activeTarget.current !== null && !mailEditorCanSwitch(editorStateRef.current, activeTarget.current, editorNeedsSaveRef.current),
    onSelectGarden,
    allowNavigation: ({ currentLocation, nextLocation }) => {
      return requestPending.current && mailAcceptanceNavigation(generationAttempt.latest.current, generation.client, currentLocation, nextLocation);
    },
    operationPending: () => {
      if (requestPending.current) return true;
      const current = editorStateRef.current;
      const target = activeTarget.current;
      return target !== null && (current?.target !== target || current.kind === "loading" || textEditorOperating(current, target));
    },
  });

  useUnmount(() => {
    generationAttempt.set(null); requestPending.current = false; editorStateRef.current = null;
    copyAbortRef.current?.abort();
    copyControllerRef.current?.invalidate();
  });

  function invalidateCopy() {
    copyAbortRef.current?.abort();
    copyControllerRef.current?.invalidate();
    setCopyState(null);
  }

  const editInput = composeInputEditor(setCheck, reduceMailCheck);

  function editField(field: CopyField, value: string) {
    invalidateCopy();
    setManualOpen(true);
    setManualEdit((current) => editMailManualField(current, field, value));
  }

  function canStartGeneration() {
    const pending = generationAttempt.latest.current;
    if (requestPending.current || (pending !== null && (pending.receipt === null || generation.runId !== pending.receipt.target.runId))) return false;
    return canGenerate && (observation.kind !== "completed" || mailEditorCanSwitch(editorStateRef.current, editorTarget, editorNeedsSaveRef.current));
  }

  async function generate(preserve = false) {
    if (!canStartGeneration()) return;
    const parsed = parseMailInput(mailWire({ originalEmail, replyPoints, tone, language }));
    if (parsed.kind !== "accepted") return;
    const input = { ...mailInputToWire(parsed.value) };
    const attempt: MailGenerationAttempt = { id: Symbol("mail-generation-attempt"), owner: generation.client, source: manualActive ? null : editorTarget,
      parentRunId: generation.runId, sourceSearch: searchParams.toString(), preserve, enteredResult: false, value: null, receipt: null };
    requestPending.current = true; revealNoticeAfterRequest.current = true;
    try {
      setRecoveryPending(true);
      generationAttempt.set(attempt);
      setChooseInheritance(false); setSubmissionMessage(null);
      const options = { onAccepted: (receipt: NonNullable<MailGenerationAttempt["receipt"]>) => {
        const latest = generationAttempt.latest.current;
        if (latest?.id !== attempt.id || receipt.target.client !== attempt.owner || receipt.parentRunId !== attempt.parentRunId) return;
        const current = editorStateRef.current;
        const value = attempt.source === null ? latestManualEdit.current.draft
          : current?.kind === "ready" && current.target === attempt.source && activeTarget.current === attempt.source ? current.value : null;
        const inherited = attempt.preserve && value !== null && decodeTextDraft("mail", JSON.stringify(value)) !== null ? value : null;
        materials.recordGeneratedFrom(receipt.target.runId, { originalEmail, replyPoints, tone, language });
        generationAttempt.set({ ...latest, receipt, value: inherited });
      } };
      const result = generation.runId === null ? await generation.submit(input, options) : await generation.regenerate(input, options);
      finishGeneration(attempt, result);
    } finally { requestPending.current = false; setRecoveryPending(false); }
  }

  function finishGeneration(attempt: MailGenerationAttempt | null, result: Awaited<ReturnType<typeof generation.confirmUnknown>>) {
    if (generationAttempt.latest.current?.id !== attempt?.id) return;
    if (!mailSubmissionChangesNotice(result)) revealNoticeAfterRequest.current = false;
    if (!["accepted", "acceptance_unknown"].includes(result.kind) && !(result.kind === "rejected" && result.reason === "busy")) generationAttempt.set(null);
    if (result.kind === "rejected" && result.reason === "storage_unavailable") setSubmissionMessage("端末に受付情報を保存できなかったため、生成していません。端末の保存領域を確認してから、もう一度生成してください。");
  }

  async function confirmUnknown() {
    if (requestPending.current) return;
    requestPending.current = true; revealNoticeAfterRequest.current = true;
    try {
      setRecoveryPending(true); setSubmissionMessage(null);
      const attempt = generationAttempt.latest.current;
      finishGeneration(attempt, await generation.confirmUnknown());
    } finally { requestPending.current = false; setRecoveryPending(false); }
  }

  function requestGeneration() {
    if (!canStartGeneration()) return;
    const current = editorStateRef.current;
    const changed = manualActive ? manualEdit.revision > 0
      : observation.kind === "completed" && current?.kind === "ready" && current.target === editorTarget &&
        (current.value.subject !== observation.original.subject || current.value.body !== observation.original.body);
    if (changed) setChooseInheritance(true);
    else void generate();
  }

  async function copyField(field: CopyField, value: string) {
    invalidateCopy();
    const expectedScope = copyScope;
    const controller = new AbortController(); copyAbortRef.current = controller;
    const current = () => !controller.signal.aborted && latestCopyScope.current === expectedScope;
    try {
      await generation.client.authorize(controller.signal);
      if (!current()) return;
      const copyController = copyControllerRef.current ?? (copyControllerRef.current = createMailCopyController());
      const writer = typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function"
        ? (text: string) => navigator.clipboard.writeText(text) : undefined;
      const request = copyController.copy(value, writer);
      const outcome = await request.promise;
      await generation.client.authorize(controller.signal);
      if (!current() || !copyController.isCurrent(request.attempt)) return;
      setCopyState({ scope: expectedScope, value: { field, kind: outcome.kind } });
    } catch (error) {
      if (!current()) return;
      if (error instanceof TextClientError && mailCopyRevokes(error.code)) revoke();
      else setCopyState({ scope: expectedScope, value: { field, kind: "failed" } });
    }
  }

  if (accessRevoked) return <section><h2>利用権限を確認できません</h2><RefusedRunGuide handling="erase_and_close" organizationId={gardenState.selectedGardenId} onStartOver={startOver}><button className="compose-copy" type="button" onClick={onRefreshGardens}>園情報を再確認する</button></RefusedRunGuide></section>;

  const copiedField = copyState?.scope === copyScope && copyState.value.kind === "success" ? copyState.value.field : null;

  const form = (
    <form className="compose-form compose-layout" onSubmit={(event) => { event.preventDefault(); requestGeneration(); }} noValidate>
      <ComposeInputCard
        featureId="mail"
        heading="返信の材料を入力"
        privacyNote="生成を実行すると、入力した材料を処理に送信します。入力材料と生成前の手動編集は再読み込みで失われます。生成後の下書きは自動保存し、同じ結果から再取得できます。画面移動・園切替は確認し、ログインが切れたときは安全のため画面の内容を破棄します。個人情報は必要最小限にしてください。"
        onContinue={check.phase === "input" ? continueToPrivacy : null}
      >
        <ComposeField {...inputField("original_email")} label="受信したメール" requirement="必須" hint="相手から届いたメール本文を貼り付けます。">
          {(control) => (
            <textarea
              {...control}
              value={originalEmail}
              onChange={(event) => editInput("original_email", () => setOriginalEmail(event.currentTarget.value))}
              placeholder="例：来週の遠足について、持ち物と集合時間を確認したいです。"
              required
              spellCheck="false"
            />
          )}
        </ComposeField>

        <ComposeField {...inputField("reply_points")} label="返信で伝える要点" requirement="必須" hint="「日程OK」「資料は明日送る」など、伝えたい内容を入力します。">
          {(control) => (
            <textarea
              {...control}
              value={replyPoints}
              onChange={(event) => editInput("reply_points", () => setReplyPoints(event.currentTarget.value))}
              placeholder={"例：\n・アレルギー対応のおやつは持参OK\n・集合時間は9時"}
              required
              spellCheck="false"
            />
          )}
        </ComposeField>

        <div className="compose-options">
          <ComposeField {...inputField("tone")} label="文体・トーン" hint="相手との関係や状況に合わせます。">
            {(control) => (
              <select {...control} value={tone} onChange={(event) => editInput("tone", () => setTone(event.currentTarget.value))}>
                {MAIL_TONE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            )}
          </ComposeField>
          <ComposeField {...inputField("language")} label="言語" hint="作成したい言語を選択します。">
            {(control) => (
              <select {...control} value={language} onChange={(event) => editInput("language", () => setLanguage(event.currentTarget.value))}>
                {MAIL_LANGUAGE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            )}
          </ComposeField>
        </div>
      </ComposeInputCard>

      {check.phase === "privacy" ? (
        <ComposePrivacyCheck
          screen="mail"
          notice={{ text: `入力に個人情報が含まれるときは、実行前に確認します。${PRIVACY_CHECK_DOES_NOT_GENERATE}`, whenHintsFound: "replace" }}
          inputs={[originalEmail, replyPoints]}
          onConfirm={() => setCheck((current) => reduceMailCheck(current, { type: "confirm" }))}
          titleRef={privacyTitleRef}
          onBack={backToInput}
        />
      ) : null}

      {check.phase === "confirmed" ? (
        <ComposeConfirmedCard
          titleId="mail-unpublished-title"
          heading={generation.availability === "available" ? "入力内容を確認しました" : textUnavailableCopy(generation.availability).heading}
          headingRef={confirmedTitleRef}
          message={generation.available ? "下の生成ボタンで返信文面の下書きを作成します。メールは送信しません。" : `生成は始まりません。${manualHint}メールは送信しません。`}
          onBack={backToInput}
        />
      ) : null}

      <ComposeSubmitCard
        featureId="mail"
        heading="返信文面の生成"
        headingRef={release.generateTitleRef}
        note={generation.availability === "available" ? "確認後に下書きを作成します。再生成しても前の結果の下書きは残ります。生成後の下書きでは、版の保存・復元と共有ができます。" : `${textUnavailableCopy(generation.availability).note}${manualHint}`}
        trigger={{ type: "submit" }}
        icon="write"
        buttonLabel={generation.availability !== "available" ? mailUnavailableButton(generation.availability) : generation.runId ? "返信文面を再生成" : "返信文面を生成"}
        canGenerate={canGenerate}
      />

      <div className="compose-layout__result" data-busy={generation.busy || undefined}>
        {generation.generating ? <GenerationProgress making="text" reveal={generation.submittedHere} /> : null}
        {observation.kind === "completed" ? <MailGeneratedSource original={observation.original} settlementPending={observation.settlementPending} runSucceededHere={generation.runSucceededHere} />
          : <MailRunNotice observation={observation} noticeRef={noticeRegion} messageRef={release.messageRef} onRetryObservation={generation.retryObservation}
            recovery={<TextRecoveryGuide recovery={generation.recovery} confirm={{ locked: recoveryPending, onPress: () => { void confirmUnknown(); } }} release={{ locked: recoveryPending, onPress: release.ask }} />} />}
        {submission?.kind === "quota_rejected" ? <p role="alert">利用枠を超えています。入力と現在の下書きは保持しています。{submission.retry === "explicit" ? "利用枠を確認した後、生成ボタンから明示的に再試行できます。" : TEXT_RETRY_STORAGE_BLOCKED}</p> : null}
        {submission?.kind === "suspended_rejected" ? <p role="alert">{textSuspensionMessage(submission)}</p> : null}
        <TextRequestRejectionRegion submission={submission} />
        {submissionMessage ? <p role="alert">{submissionMessage}</p> : null}

        {editorNeedsSave && readyEditor !== null && !textEditorUnsaved(editorState, editorTarget) ? <p role="status">編集を元に戻した場合は「版を保存」で確定してから、別の結果へ移動・再生成してください。</p> : null}
        {editorTarget !== null ? <fieldset className="text-draft-editor-frame" disabled={generation.busy}>
          <PersistentTextEditor target={editorTarget} {...(seed ? { initialDraft: seed } : {})} copyFields={["subject", "body"]} onUnauthorized={revoke} onChange={(state) => {
            if (state.target !== editorTarget) return;
            const needsSave = mailEditorNeedsSave(editorStateRef.current, state, editorNeedsSaveRef.current);
            editorNeedsSaveRef.current = needsSave; setEditorNeedsSave(needsSave);
            editorStateRef.current = state; setEditorState(state);
          }} />
        </fieldset> : null}

        {!generation.busy && editorCanSwitch && keptEditTargets !== null ? <MailKeptEditsNav targets={keptEditTargets} search={searchParams.toString()} /> : null}

        {refusedRun === null ? null : <RefusedRunGuide handling={refusedRun} organizationId={gardenState.selectedGardenId} onStartOver={startOver} />}

        {hasSource && manualActive ? (
          <MailSourcePanel
            enabled={sourceScopeReady}
            runId={sourceRunId}
            organizationId={sourceOrganizationId}
            userId={userId}
            canUseSource={body.length === 0 && !generation.busy}
            onUnauthorized={revoke}
            onIdentityMismatch={() => { setSourceRefused(true); eraseAndClose(); }}
            onUseSource={(content) => {
              invalidateCopy();
              setManualOpen(true);
              setManualEdit((current) => attachMailSource(current, content));
            }}
          />
        ) : null}
      </div>

      {manualEditor.toggle !== "hidden" ? (
        <div className="compose-check-actions">
          <button className="compose-secondary" type="button" aria-expanded={manualEditor.visible} aria-controls={manualEditor.visible ? "mail-manual-edit" : undefined}
            aria-describedby={manualEditor.toggle === "locked" ? "mail-manual-locked" : undefined}
            disabled={generation.busy || manualEditor.toggle === "locked"} onClick={() => setManualOpen((open) => !open)}>
            件名と本文を自分で書く
          </button>
          {manualEditor.toggle === "locked" ? <p className="compose-privacy" id="mail-manual-locked">入力した内容があるため、編集欄は閉じられません。</p> : null}
        </div>
      ) : null}
      {manualEditor.visible ? <fieldset id="mail-manual-edit" className="compose-card" aria-labelledby="mail-edit-title" disabled={generation.busy}>
        <ComposeCardHeading id="mail-edit-title" heading="件名と本文を編集" badge="手動" />

        <div className="compose-edit-field">
          <div className="compose-field__label">
            <label htmlFor="mail-subject">件名</label>
            <button className="compose-copy compose-copy--field" type="button" onClick={() => void copyField("subject", subject)}>
              <CopyLabel copied={copiedField === "subject"}>件名をコピー</CopyLabel>
            </button>
          </div>
          <input id="mail-subject" type="text" value={subject} onChange={(event) => editField("subject", event.currentTarget.value)} placeholder="件名を入力" />
        </div>

        <div className="compose-edit-field">
          <div className="compose-field__label">
            <label htmlFor="mail-body">本文</label>
            <button className="compose-copy compose-copy--field" type="button" onClick={() => void copyField("body", body)}>
              <CopyLabel copied={copiedField === "body"}>本文をコピー</CopyLabel>
            </button>
          </div>
          <textarea id="mail-body" value={body} onChange={(event) => editField("body", event.currentTarget.value)} placeholder="本文を入力、または確認済みの元出力を明示操作で入れます。" spellCheck="false" />
        </div>

        {[...subject].length > 4096 || [...body].length > 4096 ? <p role="alert">件名と本文はそれぞれ4096文字以内にしてください。内容は切り詰めていません。</p> : null}
        <ComposeCopyStatus state={copyState?.scope === copyScope ? copyState.value : null} message={copyStateMessage} />
      </fieldset> : null}
    </form>
  );

  function continueToPrivacy() {
    setCheck((current) => reduceMailCheck(current, { type: "continue", draft: { originalEmail, replyPoints, tone, language } }));
  }

  return (
    <>
      <GardenSelector state={gardenState} onSelect={navigation.chooseGarden} onRetry={onRefreshGardens} />
      <GardenGenerationBlock gardenState={gardenState} featureId="mail" onRecheck={onRecheckGardens} />
      {form}
      {chooseInheritance ? <MailInheritanceDialog onCancel={() => setChooseInheritance(false)} canInherit={decodeTextDraft("mail", JSON.stringify(manualActive ? manualEdit.draft : readyEditor?.value)) !== null} onChoose={(preserve) => { void generate(preserve); }} /> : null}
      <AcceptanceReleaseDialog featureId="mail" confirmation={release.confirmation} locked={recoveryPending} onReleased={() => { generationAttempt.set(null); setSubmissionMessage(null); }} />
      <ComposeLeaveDialog {...mailLeaveDialogCopy} locked={editorOperationPending || recoveryPending} destination={navigation.pending} onStay={navigation.stay} onLeave={navigation.leave} />
    </>
  );
}

function MailKeptEditsNav({ targets, search }: { readonly targets: MailKeptEditTargets; readonly search: string }) {
  return (
    <nav className="compose-source" aria-label="この画面で保持している編集">
      <p>{mailKeptEditsLead(targets)}</p>
      {targets.kind === "manual" ? null : targets.results.map(({ runId, position }) => <p key={runId}><Link to={mailRunLocation(search, runId)}>{position}つ目の結果の編集へ戻る</Link></p>)}
      {targets.kind === "results" ? null : <p><Link to={mailRunLocation(search, null)}>生成前の手動編集へ戻る</Link></p>}
    </nav>
  );
}

function MailInheritanceDialog({ onCancel, onChoose, canInherit }: { readonly onCancel: () => void; readonly onChoose: (preserve: boolean) => void; readonly canInherit: boolean }) {
  const { dialogRef: ref, initialFocusRef: cancel } = useModalDialog();
  return <dialog ref={ref} className="compose-dialog" aria-labelledby="mail-inherit-title" onCancel={(event) => { event.preventDefault(); onCancel(); }}>
    <h2 id="mail-inherit-title">編集内容を引き継ぎますか？</h2>
    <p>引き継ぐ場合、新しく生成する文面の下書きには現在の件名と本文を使います。AIの元出力は別に残ります。</p>
    {!canInherit ? <p role="status">編集内容が引継ぎ上限を超えています。戻って短くするか、新しい生成結果を使ってください。</p> : null}
    <div className="compose-dialog__actions">
      <button ref={cancel} type="button" onClick={onCancel}>戻る</button>
      <button type="button" onClick={() => onChoose(false)}>新しい生成結果を使う</button>
      <button type="button" disabled={!canInherit} onClick={() => onChoose(true)}>編集を引き継いで生成</button>
    </div>
  </dialog>;
}
