import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type Dispatch,
} from "react";
import { useServerAi, type ServerAiView } from "./useServerAi.ts";
import { sharePostWithMedia } from "../lib/deviceShare.ts";
import { browserEscapeEnv, settleOrEscape, STUCK } from "../lib/settle.ts";
import {
  composeDraftPost,
  createDraftId,
  draftReducer,
  canShareDraft, createInitialState, isPending,
  type Draft,
  type DraftAction,
  type DraftState,
  type Media,
  type MediaKind,
} from "../lib/draft.ts";
import { runGeneration } from "../lib/generation.ts";

import { startDeviceSave } from "../lib/saveFlow.ts";

import { browserStorage } from "../lib/welcome.ts";
import { useNavigation, type Navigation } from "./useNavigation.ts";

export type ToastAction = { label: string; run: () => void };
export type ToastState = { id: number; message: string; action?: ToastAction };
export type PostShareResult = "shared" | "cancelled" | "failed" | "stuck" | "busy";
type PostShareState = { draftId: string; mediaId: string | undefined; result: PostShareResult };

export type App = {
  state: DraftState;
  dispatch: Dispatch<DraftAction>;
  nav: Navigation;

  aiEnabled: boolean;
  serverAiState: ServerAiView;
  recheckAi: () => Promise<void>;
  cancelAi: (draftId?: string) => void;
  autoSummary: boolean;
  setAutoSummary: (enabled: boolean) => void;
  captureKind: MediaKind;
  setCaptureKind: (kind: MediaKind) => void;
  // True while a share sheet / download hand-off is being opened (NFR-01).
  saveBusy: boolean;

  toast: ToastState | null;
  showToast: (message: string, action?: ToastAction) => void;
  captureFile: (file: File, fallbackKind: MediaKind, source?: "library" | "interrupted") => Promise<void>;
  // Starts synchronously (call it straight from a click handler).
  saveMedia: (draftId: string, mode?: "auto" | "download") => Promise<void>;
  goNext: (discard?: boolean) => void;
  openPostSheet: (draftId: string) => void;
  markOpenedInX: (draftId: string) => void;
  postShareBusy: boolean;
  postShareResult: PostShareState | null;
  shareWithMedia: (draft: Draft, file: File) => Promise<PostShareResult>;
  retryGenerate: (draftId: string) => Promise<void>;
};

export function findDraftIn(state: DraftState, draftId: string | null): Draft | null {
  if (!draftId) return null;
  if (state.current.id === draftId) return state.current;
  return state.history.find((draft) => draft.id === draftId) ?? null;
}

const mediaNoun = (kind: MediaKind) => (kind === "video" ? "動画" : "写真");

function newId(): string {
  return typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function kindOf(file: File, fallback: MediaKind): MediaKind {
  if (file.type.startsWith("video/")) return "video";
  if (file.type.startsWith("image/")) return "photo";
  return fallback;
}

export function useController(firstRun: boolean): App {
  const [state, dispatch] = useReducer(draftReducer, undefined, () => createInitialState());
  const stateRef = useRef(state);
  useLayoutEffect(() => {
    stateRef.current = state;
  }, [state]);

  const [captureKind, setCaptureKind] = useState<MediaKind>("photo");
  const [saveBusy, setSaveBusy] = useState(false);
  const saveBusyRef = useRef(false);
  const postShareRef = useRef(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const sequence = useRef(0);
  const [quotaReached, setQuotaReached] = useState(false);
  const active = useRef<{ draftId: string; mediaId: string; number: number } | null>(null);
  const findDraft = useCallback((draftId: string | null) => findDraftIn(stateRef.current, draftId), []);
  const nav = useNavigation({ view: firstRun ? "welcome" : "composer" }, (id) => findDraft(id) !== null);
  const server = useServerAi();

  const [autoSummary, setAutoSummaryState] = useState(() => {
    try { return browserStorage()?.getItem("lt-share:auto-summary") !== "0"; } catch { return true; }
  });
  const stopActive = useCallback(() => {
    active.current = null;
    server.cancel();
  }, [server.cancel]);
  const cancelAi = useCallback((draftId?: string) => {
    if (!draftId || active.current?.draftId === draftId) stopActive();
    const snapshot = stateRef.current;
    for (const draft of [snapshot.current, ...snapshot.history]) {
      if ((!draftId || draft.id === draftId) && isPending(draft)) {
        dispatch({ type:"generateFailed", draftId:draft.id, mediaId:draft.media?.id,
          reason:"failed", errorCode:"cancelled" });
      }
    }
  }, [stopActive]);
  const setAutoSummary = useCallback((enabled: boolean) => {
    if (!enabled) cancelAi();
    setAutoSummaryState(enabled);
    try { browserStorage()?.setItem("lt-share:auto-summary", enabled ? "1" : "0"); } catch { /* optional preference */ }
  }, [cancelAi]);
  const aiEnabled = server.state.phase === "ready" && !quotaReached;

  const showToast = useCallback((message: string, action?: ToastAction) => {
    setToast({ id: Date.now() + Math.random(), message, action });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), toast.action ? 9000 : 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Use the draft state as the queue: removal also releases a waiting File.
  // No persisted jobs and no automatic retry after a quota or connection error.
  useEffect(() => () => { active.current = null; }, []);
  useEffect(() => {
    const running = active.current;
    if (running) {
      const owner = findDraftIn(state, running.draftId);
      if (owner?.media?.id === running.mediaId && owner.queueNumber === running.number &&
          owner.generation === "generating") return;
      stopActive();
    }
    const queue = [...state.history, state.current]
      .filter(d => d.generation === "queued")
      .sort((a,b) => a.queueNumber! - b.queueNumber!);
    if (!queue.length || server.state.phase === "checking") return;
    // After a 429 only an explicit retry may probe for recovery.
    if (!aiEnabled && !(quotaReached && queue[0]?.manualRequest && server.state.phase === "ready")) {
      for (const d of queue) dispatch({ type:"generateFailed", draftId:d.id,
        reason:quotaReached ? "quota" : "failed", errorCode:quotaReached ? undefined : "unavailable" });
      return;
    }
    const draft = queue[0]!;
    const image = draft.media?.file;
    if (!image || !draft.media) {
      dispatch({ type:"generateFailed", draftId:draft.id, reason:"failed" });
      return;
    }
    const job = {draftId:draft.id, mediaId:draft.media.id, number:draft.queueNumber!};
    active.current = job;
    void runGeneration({
      provider:server.provider, image, tags:draft.tags, draftId:job.draftId, mediaId:job.mediaId,
      dispatch(action) {
        if (active.current !== job) return;
        if (action.type === "generateFailed" && action.reason === "quota") setQuotaReached(true);
        if (action.type === "generateDone") setQuotaReached(false);
        if (action.type !== "generateStart") active.current = null;
        dispatch(action);
      },
    });
  }, [state, server.state.phase, aiEnabled, quotaReached, server.provider, stopActive]);

  const enqueue = useCallback((draftId: string, manual: boolean) => {
    dispatch({ type: "enqueue", draftId, manual, queueNumber: ++sequence.current });
  }, []);

  const retryGenerate = useCallback(async (draftId: string) => {
    const draft = findDraftIn(stateRef.current, draftId);
    if (!draft?.media || isPending(draft) || server.state.phase !== "ready") return;
    enqueue(draftId, true);
  }, [enqueue, server.state.phase]);

  const captureFile = useCallback(async (file: File, fallbackKind: MediaKind, source?: "library" | "interrupted") => {
    const current = stateRef.current.current;
    if (active.current?.draftId === current.id) stopActive();
    const kind = kindOf(file, fallbackKind);
    const media: Media = {
      id: newId(), kind, file, source:source === "library" ? "library" : "camera",
      mime: file.type || (kind === "photo" ? "image/jpeg" : "video/mp4"),
      name: file.name, size: file.size, saveStatus: "unsaved",
    };
    dispatch({ type:"mediaCaptured", draftId:current.id, media });
    if (source !== "interrupted" && autoSummary && (current.media || current.bodySource !== "user")) {
      if (quotaReached) dispatch({type:"generateFailed", draftId:current.id, reason:"quota"});
      else if (server.state.phase !== "unavailable") enqueue(current.id, false);
    }
  }, [stopActive, autoSummary, quotaReached, server.state.phase, enqueue]);

  // Not an async function on purpose: everything up to navigator.share() has to run
  // synchronously inside the click handler (iOS user activation). The blob therefore
  // comes from memory only; the buttons stay disabled until the media is loaded.
  const saveMedia = useCallback(
    (draftId: string, mode: "auto" | "download" = "auto"): Promise<void> => {
      if (saveBusyRef.current || postShareRef.current) return Promise.resolve();
      const media = findDraftIn(stateRef.current, draftId)?.media;
      if (!media) return Promise.resolve();

      const started = startDeviceSave({ blob: media.file, media, mode });
      if (started.status === "not-ready") {
        showToast(`${mediaNoun(media.kind)}を読み込み中です。読み込みが終わってからもう一度押してください`);
        return Promise.resolve();
      }

      saveBusyRef.current = true;
      setSaveBusy(true);
      return started.outcome
        .then(
          (outcome) => {
            // Cancelled: nothing changes. Otherwise (hand-off, or a share call that never
            // came back) record handoff only; "saved" is never assumed.
            if (outcome !== "cancelled") dispatch({ type: "saveHandedOff", draftId, mediaId: media.id });
          },
          () => dispatch({ type: "saveFailed", draftId, mediaId: media.id }),
        )
        .finally(() => {
          saveBusyRef.current = false;
          setSaveBusy(false);
        });
    },
    [showToast],
  );

  /* ---------- 次の投稿へ (FR-10) ---------- */

  const goNext = useCallback((discard = false) => {
    const current = stateRef.current.current;
    if (!current.media && !current.body.trim()) {
      showToast("まだ記録も投稿文もありません。入力してから次へ進めます");
      return;
    }
    if (postShareRef.current || saveBusyRef.current) return;
    if (discard && active.current?.draftId === current.id) stopActive();
    dispatch({type:"nextDraft", now:Date.now(), id:createDraftId(), discard});
    if (nav.entry.sheetDraftId) nav.closeSheet();
    window.scrollTo({top:0});
    showToast(discard ? "前の投稿案を消去しました" : "前の投稿案はこのページの下書きにあります");
  }, [showToast, stopActive, nav]);

  /* ---------- post check / hand-off to X (FR-08, FR-09) ---------- */

  const openPostSheet = useCallback((draftId: string) => nav.openSheet(draftId), [nav]);

  const markOpenedInX = useCallback((draftId: string) => {
    dispatch({ type: "openedInX", draftId });
  }, []);

  // App-scoped lock also covers closing and reopening the post sheet.
  const [postShareBusy, setPostShareBusy] = useState(false);
  const [postShareResult, setPostShareResult] = useState<PostShareState | null>(null);
  const shareWithMedia = useCallback(
    async (draft: Draft, file: File): Promise<PostShareResult> => {
      if (postShareRef.current || saveBusyRef.current || !canShareDraft(draft) ||
          findDraftIn(stateRef.current, draft.id) !== draft || !draft.media?.file) return "busy";
      postShareRef.current = true;
      setPostShareBusy(true);
      setPostShareResult(null);
      const finish = (result: PostShareResult) => {
        setPostShareResult({ draftId: draft.id, mediaId: draft.media?.id, result });
        return result;
      };
      try {
        // Do not await storage, clipboard or network before share(): iOS needs
        // the original tap's activation. The File is prepared by PostSheet.
        const result = await settleOrEscape(sharePostWithMedia(file, composeDraftPost(draft)), browserEscapeEnv());
        if (result === STUCK) return finish("stuck");
        if (result === "shared" && findDraftIn(stateRef.current, draft.id) === draft) {
          dispatch({type:"shared", draftId:draft.id});
          showToast("共有先へ渡しました。Xで" + mediaNoun(draft.media!.kind) + "と本文を確認してください");
        }
        return finish(result);
      } catch {
        return finish("failed");
      } finally {
        postShareRef.current = false;
        setPostShareBusy(false);
      }
    },
    [showToast],
  );

  return {
    state,
    dispatch,
    nav,

    aiEnabled,
    serverAiState: server.state,
    recheckAi: server.recheck,
    cancelAi,
    autoSummary,
    setAutoSummary,
    captureKind,
    setCaptureKind,
    saveBusy,

    toast,
    showToast,
    captureFile,
    saveMedia,
    goNext,
    openPostSheet,
    markOpenedInX,
    shareWithMedia,
    postShareBusy,
    postShareResult,
    retryGenerate,
  };
}
