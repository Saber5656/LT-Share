// Draft state for LT Share. Pure logic only: no DOM, storage or network.
// Ported from the approved screen mock (mock/src/lib/draft.ts) and extended with
// legacy device-export states and page-scoped drafts.

import type { AiErrorCode } from './aiErrors.ts';
export type MediaKind = "photo" | "video";

// "unsaved"    held in the app; existence of a device original is unconfirmed
// "confirming" legacy name: an export was handed off; no confirmation is requested
// "saved"      the user confirmed the file is in the photo library / gallery
// "failed"     the share/download call threw; retry or fall back to a download
// The reducer accepts confirmation actions for compatibility. The UI never assumes success.
export type SaveStatus = "unsaved" | "confirming" | "saved" | "failed";
export type Generation = "queued" | "idle" | "generating" | "done" | "failed" | "quota";
export type BodySource = "none" | "ai" | "user";

export type Media = {
  // Kept only in this page. No storage, serialization or server-side history.
  file?: File;
  id: string;
  kind: MediaKind;
  mime: string;
  name: string;
  size: number;
  saveStatus: SaveStatus;
  // Optional for old drafts. Library selection may also offer capture on some OSes,
  // so it is not proof that an original exists in Photos.
  source?: "camera" | "library";
};

export type Draft = {
  id: string;
  index: number;
  createdAt: number;
  updatedAt: number;
  // Snapshot of the hashtags used by this draft (FR-01).
  tags: string[];
  body: string;
  bodySource: BodySource;
  suggestion?: string;
  previousBody?: Pick<Draft, "body" | "bodySource" | "generatedFrom">;
  generatedFrom?: string;
  shared?: boolean;
  queueNumber?: number;
  manualRequest?: boolean;
  media: Media | null;
  includeDeveloper: boolean;
  generation: Generation;
  generationError?: AiErrorCode;
  // The draft was handed to X. Never means "posted" (FR-11).
  openedInX: boolean;
};

export type DraftState = {
  current: Draft;
  history: Draft[];
  nextId: number;
};

export type DraftAction =
  | { type: "addTags"; input: string }
  | { type: "removeTag"; tag: string }
  | { type: "mediaCaptured"; draftId: string; media: Media }
  | { type: "saveHandedOff"; draftId: string; mediaId: string }
  | { type: "saveConfirmed"; draftId: string; mediaId: string }
  | { type: "saveDeclined"; draftId: string; mediaId: string }
  | { type: "saveFailed"; draftId: string; mediaId: string }
  | { type: "generateStart"; draftId: string; mediaId?: string }
  | { type: "generateDone"; draftId: string; mediaId?: string; text: string }
  | { type: "generateFailed"; draftId: string; mediaId?: string; reason: "failed" | "quota"; errorCode?: AiErrorCode }
  | { type: "enqueue"; draftId: string; queueNumber: number; manual: boolean }
  | { type: "setBody"; draftId?: string; body: string }
  | { type: "acceptSuggestion" | "discardSuggestion" | "undoSuggestion" | "shared"; draftId: string }
  | { type: "deleteDraft"; draftId: string }
  | { type: "clearHistory" }
  | { type: "setIncludeDeveloper"; value: boolean }
  | { type: "openedInX"; draftId: string }
  // `id` should be a createDraftId(); the counter-based fallback exists for tests and old data.
  | { type: "nextDraft"; now?: number; id?: string; discard?: boolean };

export const X_POST_LIMIT = 280;
export const DEVELOPER_LABEL = "開発者：";

// Avoid reusing an ID from a previous document in the browser history.
export function createDraftId(): string {
  const random = globalThis.crypto;
  const suffix =
    typeof random?.randomUUID === "function"
      ? random.randomUUID()
      : Array.from({ length: 4 }, () => Math.random().toString(36).slice(2, 8).padEnd(6, "0")).join("");
  return `d-${suffix}`;
}

export function createDraft({
  id,
  index,
  tags,
  now = Date.now(),
}: {
  id: string;
  index: number;
  tags: string[];
  now?: number;
}): Draft {
  return {
    id,
    index,
    createdAt: now,
    updatedAt: now,
    tags: [...tags],
    body: "",
    bodySource: "none",
    media: null,
    includeDeveloper: false,
    generation: "idle",
    openedInX: false,
  };
}

export function createInitialState(tags: string[] = [], now = Date.now()): DraftState {
  return { current: createDraft({ id: createDraftId(), index: 1, tags, now }), history: [], nextId: 2 };
}

/* ---------- hashtags (FR-01) ---------- */

export function parseTags(input: string): string[] {
  return input
    .split(/[\s,、，]+/)
    .map((token) => token.replace(/^[#＃]+/, "").trim())
    .filter((token) => token.length > 0)
    .map((token) => `#${token}`);
}

export function addTags(current: string[], input: string): string[] {
  const seen = new Set(current.map((tag) => tag.toLowerCase()));
  const next = [...current];

  for (const tag of parseTags(input)) {
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    next.push(tag);
  }

  return next;
}

/* ---------- composing the post (FR-07, FR-08) ---------- */

export function composePost({
  body,
  tags,
  includeDeveloper,
}: {
  body: string;
  tags: string[];
  includeDeveloper: boolean;
}): string {
  return [body.trim(), includeDeveloper ? DEVELOPER_LABEL : "", tags.join(" ")]
    .filter((part) => part.length > 0)
    .join("\n\n");
}

export function composeDraftPost(draft: Draft): string {
  return composePost({ body: draft.body, tags: draft.tags, includeDeveloper: draft.includeDeveloper });
}

/** Reserve the developer label too, so enabling it later does not overflow. */
export function summaryCharacterBudget(tags: string[]): number {
  const suffix = composePost({body:'', tags, includeDeveloper:true});
  const available = X_POST_LIMIT - xWeightedLength(suffix) - 2;
  return Math.max(0, Math.min(100, Math.floor(available / 2)));
}

// X counts most CJK characters as 2 and Latin/punctuation ranges as 1, and every
// URL as 23. Emoji sequences are not special-cased, so this is a (slightly
// pessimistic) estimate. See https://docs.x.com/fundamentals/counting-characters
const SINGLE_WEIGHT_RANGES: Array<[number, number]> = [
  [0, 4351],
  [8192, 8205],
  [8208, 8223],
  [8242, 8247],
];
const URL_WEIGHT = 23;
// A URL runs over ASCII characters only: text that follows it (Japanese, full-width
// punctuation or spaces) is counted normally instead of being swallowed by the URL.
const URL_PATTERN = /https?:\/\/[\x21-\x7e]+/gi;

export function xWeightedLength(text: string): number {
  let length = 0;
  const withoutUrls = text.normalize("NFC").replace(URL_PATTERN, () => {
    length += URL_WEIGHT;
    return "";
  });

  for (const char of withoutUrls) {
    const codePoint = char.codePointAt(0) ?? 0;
    const single = SINGLE_WEIGHT_RANGES.some(([start, end]) => codePoint >= start && codePoint <= end);
    length += single ? 1 : 2;
  }

  return length;
}

/* ---------- reducer ---------- */

function updateDraft(state: DraftState, draftId: string, update: (draft: Draft) => Draft): DraftState {
  if (state.current.id === draftId) {
    return { ...state, current: update(state.current) };
  }

  const index = state.history.findIndex((draft) => draft.id === draftId);
  if (index < 0) return state;
  return { ...state, history: state.history.map((draft, i) => (i === index ? update(draft) : draft)) };
}

// Applies `next` to a draft's media only when the draft still holds that media
// (a re-recording or a stale async result must not touch the new one).
function updateMediaStatus(
  state: DraftState,
  draftId: string,
  mediaId: string,
  next: (status: SaveStatus, media: Media) => SaveStatus,
): DraftState {
  const draft = state.current.id === draftId ? state.current : state.history.find((d) => d.id === draftId);
  const media = draft?.media;
  if (!draft || !media || media.id !== mediaId) return state;

  const status = next(media.saveStatus, media);
  if (status === media.saveStatus) return state;
  return updateDraft(state, draftId, (d) => ({ ...d, media: { ...media, saveStatus: status } }));
}

export function isPending(draft: Draft) {
  return draft.generation === "queued" || draft.generation === "generating";
}

export function canShareDraft(draft: Draft) {
  return !!draft.body.trim() && !isPending(draft) &&
    (draft.bodySource !== "ai" || draft.generatedFrom === draft.media?.id);
}

export function isEmptyDraft(draft: Draft): boolean {
  return draft.media === null && draft.body.trim().length === 0;
}

export type NextDraftBlocker = "empty";

// An optional device export does not block moving on.
// Page-local captures do not wait for a browser storage write.
export function nextDraftBlocker(draft: Draft): NextDraftBlocker | null {
  return isEmptyDraft(draft) ? "empty" : null;
}

export function canMoveToNextDraft(draft: Draft): boolean {
  return nextDraftBlocker(draft) === null;
}

export function draftReducer(state: DraftState, action: DraftAction): DraftState {
  switch (action.type) {
    case "addTags":
      return { ...state, current: { ...state.current, shared: false, openedInX: false, tags: addTags(state.current.tags, action.input) } };
    case "removeTag":
      return {
        ...state,
        current: { ...state.current, shared: false, openedInX: false, tags: state.current.tags.filter((tag) => tag !== action.tag) },
      };
    case "mediaCaptured": {
      if (state.current.id !== action.draftId) return state;
      const replaced = state.current.media && state.current.media.id !== action.media.id;
      // Keep the previous variant in history without another confirmation step.
      return {
        ...state,
        history: replaced
          ? [...state.history, { ...state.current, id: state.current.media!.id,
              generation: isPending(state.current) ? "idle" : state.current.generation }]
          : state.history,
        current: { ...state.current, media: action.media, generation: "idle", generationError: undefined,
          suggestion: undefined, previousBody: undefined, generatedFrom: undefined,
          openedInX: false, shared: false,
          ...(replaced ? { body: "", bodySource: "none" as const } : {}) },
      };
    }
    case "saveHandedOff":
      return updateMediaStatus(state, action.draftId, action.mediaId, (status) =>
        status === "saved" ? status : "confirming",
      );
    case "saveConfirmed":
      return updateMediaStatus(state, action.draftId, action.mediaId, (status, media) =>
        status === "confirming" || (status === "unsaved" && media.source === "library") ? "saved" : status,
      );
    case "saveDeclined":
      return updateMediaStatus(state, action.draftId, action.mediaId, (status) =>
        status === "confirming" ? "unsaved" : status,
      );
    case "saveFailed":
      return updateMediaStatus(state, action.draftId, action.mediaId, (status) =>
        status === "saved" ? status : "failed",
      );
    case "enqueue":
      return updateDraft(state, action.draftId, draft => ({
        ...draft, generation: "queued", generationError: undefined, queueNumber: action.queueNumber,
        manualRequest: action.manual, suggestion: undefined,
      }));
    case "generateStart":
      return updateDraft(state, action.draftId, draft =>
        action.mediaId && draft.media?.id !== action.mediaId ? draft :
        { ...draft, generationError: undefined, generation: "generating" });
    case "generateDone":
      return updateDraft(state, action.draftId, draft => {
        if (action.mediaId && draft.media?.id !== action.mediaId) return draft;
        const done = { ...draft, generation: "done" as const, generationError: undefined };
        return draft.bodySource === "user" || !!draft.body.trim()
          ? { ...done, suggestion: action.text }
          : { ...done, body: action.text, bodySource: "ai", generatedFrom: draft.media?.id,
              shared: false, openedInX: false, previousBody: undefined };
      });
    case "generateFailed":
      return updateDraft(state, action.draftId, draft =>
        action.mediaId && draft.media?.id !== action.mediaId ? draft :
        { ...draft, generation: action.reason, generationError: action.errorCode });
    case "acceptSuggestion":
      return updateDraft(state, action.draftId, draft => !draft.suggestion ? draft : ({
        ...draft, body: draft.suggestion, bodySource: "ai",
        previousBody: {body:draft.body, bodySource:draft.bodySource, generatedFrom:draft.generatedFrom},
        generatedFrom: draft.media?.id, suggestion: undefined, shared: false, openedInX: false,
      }));
    case "discardSuggestion":
      return updateDraft(state, action.draftId, draft => ({ ...draft, suggestion: undefined }));
    case "undoSuggestion":
      return updateDraft(state, action.draftId, draft => draft.previousBody === undefined ? draft :
        { ...draft, ...draft.previousBody, previousBody: undefined, shared: false, openedInX: false });
    case "setBody":
      return updateDraft(state, action.draftId ?? state.current.id, draft => ({
        ...draft, body: action.body, bodySource: "user", generatedFrom: undefined,
        previousBody: undefined, shared: false, openedInX: false,
        ...(draft.generation === "queued" && !draft.manualRequest ? {generation: "idle" as const} : {}),
      }));
    case "shared":
      return updateDraft(state, action.draftId, draft => ({ ...draft, shared: true }));
    case "deleteDraft":
      return { ...state, history: state.history.filter(draft => draft.id !== action.draftId) };
    case "clearHistory":
      return { ...state, history: [] };
    case "setIncludeDeveloper":
      return { ...state, current: { ...state.current, shared: false, openedInX: false, includeDeveloper: action.value } };
    case "openedInX":
      return updateDraft(state, action.draftId, (draft) => ({ ...draft, openedInX: true }));
    case "nextDraft": {
      if (!canMoveToNextDraft(state.current)) return state;
      const next = createDraft({
        id: action.id ?? `d${state.nextId}`,
        index: state.current.index + 1,
        tags: state.current.tags,
        now: action.now,
      });
      next.includeDeveloper = state.current.includeDeveloper;
      return { current: next, history: action.discard ? state.history : [...state.history, state.current], nextId: state.nextId + 1 };
    }
  }
}
