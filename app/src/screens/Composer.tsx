import {aiFailureMessage} from '../lib/aiErrors.ts';
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  CameraIcon,
  CaretRightIcon,
  ImagesIcon,
  PlusIcon,
  WarningCircleIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useApp } from "../app/context.ts";
import { useMedia } from "../app/useMedia.ts";
import { Footer, PostCounter, Step, ComposerHeader } from "../components/chrome.tsx";
import { CameraCapture } from "../components/CameraCapture.tsx";
import { DeviceSaveStatus, MediaFrame, mediaNoun } from "../components/media.tsx";
import { composeDraftPost, xWeightedLength, isPending, canShareDraft, type Draft, type MediaKind } from "../lib/draft.ts";

export function Composer() {
  const { state, nav } = useApp();
  const { current, history } = state;
  const picker = useRecordPicker();

  return (
    <>
      <ComposerHeader />
      <main className="screen composer" key={current.id}>
        <div className="draft-meta">
          <span>{current.index}本目の投稿案</span>
          <button type="button" className="meta-link" onClick={() => nav.push({ view: "history" })}>
            下書き {history.length}
            <CaretRightIcon size={14} weight="bold" aria-hidden="true" />
          </button>
        </div>

        <p className="session-info">下書きはこのページ内だけ。再読み込みで消えます。</p>
        <Step number={1} title="ハッシュタグ" titleId="step-tags-title" aside="複数可・次の投稿に引き継ぎ">
          <TagField />
        </Step>

        <Step
          id="step-record"
          number={2}
          title="記録"
          titleId="step-record-title"
          action={<RecordControls openPicker={picker.open} />}
        >
          <AutoSummarySetting />
          <MediaBlock openPicker={picker.open} openLibrary={picker.openLibrary} />
          {!current.media && <LibraryControl openPicker={picker.openLibrary} />}
        </Step>

        <Step number={3} title="投稿文" titleId="step-body-title" aside={<GenerationLabel />}>
          <BodyField draft={current} />
        </Step>

        <Step
          number={4}
          title="開発者をポストに含める"
          titleId="step-developer-title"
          helper="ONでハッシュタグの前に「開発者：」を追加"
          action={<DeveloperToggle />}
        />
      </main>
      {picker.inputs}
      {picker.camera}
      <ComposerFooter />
    </>
  );
}

function ComposerFooter() {
  const { state, saveBusy, postShareBusy, openPostSheet, goNext } = useApp();
  const { current } = state;
  const ready =
    canShareDraft(current) && !saveBusy && !postShareBusy;
  return (
    <Footer>
      {(current.openedInX || current.shared) && <button type="button" className="text-button" disabled={!ready} onClick={() => goNext(true)}>完了して次へ（この案を消去）</button>}
      <button type="button" className="primary-button" disabled={!ready} onClick={() => openPostSheet(current.id)}>
        ポスト確認
      </button>
    </Footer>
  );
}

/* ---------- ① hashtags (FR-01) ---------- */

function TagField() {
  const { state, dispatch } = useApp();
  const [input, setInput] = useState("");
  const tags = state.current.tags;

  const commit = () => {
    if (input.trim()) dispatch({ type: "addTags", input });
    setInput("");
  };

  return (
    <div className="tag-field">
      {tags.map((tag) => (
        <span key={tag} className="tag-chip">
          {tag}
          <button
            type="button"
            className="tag-remove"
            aria-label={`${tag}を外す`}
            onClick={() => dispatch({ type: "removeTag", tag })}
          >
            <XIcon size={14} weight="bold" aria-hidden="true" />
          </button>
        </span>
      ))}
      <label className="tag-input">
        <PlusIcon size={16} aria-hidden="true" />
        <input
          value={input}
          placeholder="タグを追加"
          aria-label="ハッシュタグを追加"
          enterKeyHint="done"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            // Space/Enter commit the tag; skip while an IME composition is active.
            if ((event.key === "Enter" || event.key === " ") && !event.nativeEvent.isComposing) {
              event.preventDefault();
              commit();
            }
          }}
          onBlur={commit}
        />
      </label>
      {tags.length === 0 ? <p className="field-note">イベントのハッシュタグを入力してください</p> : null}
    </div>
  );
}

/* ---------- ② record (FR-02, FR-03) ---------- */

const PICKER_ACCEPT = { photo: "image/*", video: "video/*" } as const;

// Keep native input compatibility, but use a visible live camera for recording.
function useRecordPicker() {
  const { captureKind, captureFile } = useApp();
  const inputs = { photo: useRef<HTMLInputElement>(null), video: useRef<HTMLInputElement>(null), library: useRef<HTMLInputElement>(null) };
  const [cameraKind, setCameraKind] = useState<MediaKind | null>(null);
  const openLibrary = () => inputs.library.current?.click();
  const camera = cameraKind ? <CameraCapture
    kind={cameraKind}
    onClose={() => setCameraKind(null)}
    onFile={(file, interrupted) => { setCameraKind(null); void captureFile(file, cameraKind, interrupted ? "interrupted" : undefined); }}
    onLibrary={() => { openLibrary(); setCameraKind(null); }}
  /> : null;

  const onPicked = (kind: MediaKind, source?: "library") => (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = ""; // so choosing the same file again still fires
    if (file) void captureFile(file, kind, source);
  };

  const hidden = (["photo", "video"] as const).map((kind) => (
    <input
      key={kind}
      ref={inputs[kind]}
      className="visually-hidden"
      type="file"
      accept={PICKER_ACCEPT[kind]}
      capture="environment"
      tabIndex={-1}
      aria-hidden="true"
      data-testid={`pick-${kind}`}
      onChange={onPicked(kind)}
    />
  ));

  return {
    open: () => setCameraKind(captureKind),
    openLibrary,
    inputs: <>{hidden}<input
      ref={inputs.library}
      className="visually-hidden"
      type="file"
      accept="image/*,video/*"
      tabIndex={-1}
      aria-hidden="true"
      data-testid="pick-library"
      onChange={onPicked("photo", "library")}
    /></>,
    camera,
  };
}

function LibraryControl({ openPicker }: { openPicker: () => void }) {
  const { saveBusy, postShareBusy } = useApp();
  return (
    <button type="button" className="outline-button library-button" onClick={openPicker} disabled={saveBusy || postShareBusy}>
      <ImagesIcon size={20} aria-hidden="true" />
      写真・動画を選ぶ
    </button>
  );
}

function RecordControls({ openPicker }: { openPicker: () => void }) {
  const { captureKind, setCaptureKind, saveBusy, postShareBusy } = useApp();

  return (
    <div className="record-controls">
      <button type="button" className="outline-button" onClick={openPicker} disabled={saveBusy || postShareBusy}>
        <CameraIcon size={20} aria-hidden="true" />
        記録する
      </button>
      <div className="segmented" role="radiogroup" aria-label="記録の種類">
        {(["photo", "video"] as const).map((kind) => (
          <button
            key={kind}
            type="button"
            role="radio"
            aria-checked={captureKind === kind}
            className="segment"
            onClick={() => setCaptureKind(kind)}
          >
            {kind === "photo" ? "写真" : "動画"}
          </button>
        ))}
      </div>
    </div>
  );
}

function MediaBlock({ openPicker, openLibrary }: { openPicker: () => void; openLibrary: () => void }) {
  const { state, captureKind, saveBusy, postShareBusy, saveMedia } = useApp();
  const draft = state.current;
  const media = draft.media;
  const view = useMedia(media);

  if (!media) {
    return (
      <>
        <button type="button" className="media-empty" onClick={openPicker} disabled={saveBusy || postShareBusy}>
          <CameraIcon size={28} aria-hidden="true" />
          <span className="media-empty-title">LTのスライドや様子を記録</span>
          <span className="media-empty-note">
            {captureKind === "video" ? "動画" : "写真"}を撮影して、投稿文をつくります
          </span>
        </button>
      </>
    );
  }

  return (
    <div className="media">
      <MediaFrame media={media} view={view} missingHint="「写真・動画を選ぶ」からもう一度選び直すか、「記録する」で撮影してください。" />
      <div className="media-actions">
        <LibraryControl openPicker={openLibrary} />
        <DeviceSaveStatus
          media={media}
          busy={saveBusy}
          ready={view?.status === "ready" && !postShareBusy}
          onSave={() => void saveMedia(draft.id)}
          onSaveByDownload={() => void saveMedia(draft.id, "download")}
        />
      </div>
    </div>
  );
}

/* ---------- ③ post text (FR-05, FR-06) ---------- */

function AutoSummarySetting() {
  const { serverAiState: ai, recheckAi, autoSummary, setAutoSummary } = useApp();
  return (
    <div className="auto-summary-setting" data-connection={ai.phase}>
      <label className="auto-summary-label">
        <input type="checkbox" checked={autoSummary} onChange={e => setAutoSummary(e.target.checked)} />
        写真・動画から自動で投稿文をつくる
      </label>
      <p className="field-note">要約時は縮小画像をCloudflareに送信します。動画は静止画のみで、音声は送りません。</p>
      {ai.phase === "unavailable" && <div className="field-note" role="status">
        サーバー要約を利用できません。手入力で続けられます。
        <button className="inline-action" type="button" onClick={() => void recheckAi()}>接続を再確認</button>
      </div>}
    </div>
  );
}

function GenerationLabel() {
  const { state } = useApp();
  const { generation, bodySource } = state.current;
  if (generation === "queued") return <>順番待ち</>;
  if (generation === "generating") return <>AIで生成中…</>;
  if (bodySource === "user") return <>編集済み</>;
  if (bodySource === "ai" && generation === "done") return <>AIで生成</>;
  return null;
}

export function BodyField({draft}: {draft: Draft}) {
  const { dispatch, serverAiState, retryGenerate, cancelAi } = useApp();
  const draftId = draft.id;
  const failed = draft.generation === "quota" ||
    (draft.generation === "failed" && draft.generationError !== "cancelled");
  const retry = () => void retryGenerate(draftId);
  const count = xWeightedLength(composeDraftPost(draft));
  const textRef = useRef<HTMLTextAreaElement>(null);

  // Grow with the text (field-sizing is not available in every mobile browser yet).
  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [draft.body, draft.generation]);

  return (
    <div className="body-field">
      {isPending(draft) && <div className="generation-line" role="status">
        <span>{draft.generation === "queued" ? "順番待ちです" : "投稿文を作成中です"}</span>
        <button className="inline-action" type="button" onClick={() => cancelAi(draftId)}>生成を中止</button>
      </div>}
      {failed && <div className="notice is-error" role="alert">
        <WarningCircleIcon size={20} aria-hidden="true" />
        <div>
          <p>{draft.generation === "quota" ? "無料枠または利用上限に達しました。手入力で続けられます。" : aiFailureMessage(draft.generationError)}</p>
          {serverAiState.phase === "ready" && <button className="inline-action" type="button" onClick={retry}>再試行</button>}
        </div>
      </div>}
      {draft.generationError === "cancelled" && <p className="field-note" role="status">{aiFailureMessage("cancelled")}</p>}
      <textarea
        ref={textRef}
        className="text-box"
        rows={3}
        value={draft.body}
        aria-label="投稿文"
        placeholder="気になったことをひとこと。手入力もできます。"
        onChange={(event) => dispatch({ type: "setBody", draftId, body: event.target.value })}
      />
      {draft.suggestion && <aside className="candidate" aria-label="AIの提案">
        <strong>AIの提案</strong>
        <p>{draft.suggestion}</p>
        <button type="button" className="small-button" onClick={() => dispatch({type:"acceptSuggestion",draftId})}>この案を使う</button>
        <button type="button" className="text-button" onClick={() => dispatch({type:"discardSuggestion",draftId})}>閉じる</button>
      </aside>}
      <div className="body-actions">
        {draft.previousBody !== undefined && <button className="inline-action" type="button" onClick={() => dispatch({type:"undoSuggestion",draftId})}>元に戻す</button>}
        {draft.media && serverAiState.phase === "ready" && !failed && !isPending(draft) &&
          <button type="button" className="inline-action" onClick={retry}>{draft.body ? "投稿文を作り直す" : "投稿文をつくる"}</button>}
        <PostCounter count={count} />
      </div>
    </div>
  );
}

/* ---------- ④ developer (FR-07) ---------- */

function DeveloperToggle() {
  const { state, dispatch } = useApp();
  const on = state.current.includeDeveloper;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-labelledby="step-developer-title"
      className="switch"
      onClick={() => dispatch({ type: "setIncludeDeveloper", value: !on })}
    >
      <span className="switch-thumb" />
    </button>
  );
}
