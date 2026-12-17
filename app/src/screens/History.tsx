import { findDraftIn } from "../app/controller.ts";
import { CaretRightIcon, InfoIcon } from "@phosphor-icons/react";
import { useApp } from "../app/context.ts";
import { useMedia } from "../app/useMedia.ts";
import { BackHeader, Footer, Sheet } from "../components/chrome.tsx";
import { DraftStatus, draftExcerpt } from "../components/draftBits.tsx";
import { DeviceSaveStatus, MediaFrame, MediaThumb } from "../components/media.tsx";
import { canShareDraft, type Draft } from "../lib/draft.ts";
import { useState } from "react";
import { BodyField } from "./Composer.tsx";

const DISCLAIMER = "X上で修正した内容や、投稿したかどうかは、ここには反映されません。";

export function History() {
  const { state, nav, dispatch } = useApp();
  const [clear,setClear] = useState(false);
  const [limit,setLimit] = useState(8);
  const bytes = state.history.reduce((n,d) => n + (d.media?.size ?? 0), 0);
  // Newest first.
  const drafts = [...state.history].sort((a, b) => b.index - a.index);

  return (
    <>
      <BackHeader title="下書き" onBack={nav.back} />
      <main className="screen history">
        <p className="screen-lead">このページを再読み込みすると下書きは消えます。{DISCLAIMER}</p>
        {drafts.length === 0 ? (
          <p className="empty-note">下書きはまだありません。「次の投稿へ」でここに残せます。</p>
        ) : (
          <ul className="draft-list">
            {drafts.slice(0, limit).map((draft) => (
              <li key={draft.id}>
                <DraftRow draft={draft} />
              </li>
            ))}
          </ul>
        )}

        {drafts.length > limit && <button type="button" className="text-button" onClick={() => setLimit(limit + 8)}>さらに表示</button>}
        {!!drafts.length && <>
          <p className="field-note">{drafts.length}件・添付合計 {bytes < 1_000_000
            ? Math.ceil(bytes / 1000) + " KB" : (bytes / 1_000_000).toFixed(1) + " MB"}</p>
          <button className="text-button danger" type="button" onClick={() => setClear(true)}>下書きをすべて削除</button>
          <Sheet open={clear} onClose={() => setClear(false)} title="下書きをすべて削除しますか？" description="このページの下書きと添付を消去します。作成中の投稿案と写真アプリの原本は残ります。">
            <button className="primary-button" type="button" onClick={() => { dispatch({type:"clearHistory"}); setClear(false); }}>すべて削除する</button>
            <button className="text-button" type="button" onClick={() => setClear(false)}>キャンセル</button>
          </Sheet>
        </>}
        <LegacyCleanup />
        <button type="button" className="about-button" onClick={() => nav.push({ view: "welcome" })}>
          <InfoIcon size={20} aria-hidden="true" />
          使い方とデータの扱い
        </button>
      </main>
    </>
  );
}

// The only operation on the previous store is explicit removal.
function LegacyCleanup() {
  const [confirm, setConfirm] = useState(false);
  const [status, setStatus] = useState<"idle" | "pending" | "blocked" | "done" | "failed">("idle");
  const pending = status === "pending" || status === "blocked";
  function remove() {
    setConfirm(false);
    setStatus("pending");
    try {
      const request = window.indexedDB.deleteDatabase("lt-share");
      request.onblocked = () => setStatus("blocked");
      request.onsuccess = () => setStatus("done");
      request.onerror = () => setStatus("failed");
    } catch {
      setStatus("failed");
    }
  }
  return (
    <details className="detail-note">
      <summary>以前のバージョンで保存したデータについて</summary>
      <p>旧版の下書きは読み込みません。以前このブラウザに保存した投稿案と添付だけを削除できます。</p>
      {status !== "done" && <button className="text-button danger" type="button"
        disabled={pending} onClick={() => setConfirm(true)}>旧版のデータを削除</button>}
      {status !== "idle" && <p role="status">
        {status === "pending" && "削除しています…"}
        {status === "blocked" && "削除を待っています。旧版のLT Shareを開いているタブを閉じてください。"}
        {status === "done" && "旧版のデータを削除しました。"}
        {status === "failed" && "削除できませんでした。ブラウザのサイトデータ設定をご確認ください。"}
      </p>}
      <Sheet open={confirm} onClose={() => setConfirm(false)} title="旧版のデータを削除しますか？"
        description="元に戻せません。このページの下書き、写真アプリの原本、自動要約の設定は残ります。">
        <button type="button" className="primary-button" onClick={remove}>旧版のデータだけ削除する</button>
        <button type="button" className="text-button" onClick={() => setConfirm(false)}>キャンセル</button>
      </Sheet>
    </details>
  );
}

function DraftRow({ draft }: { draft: Draft }) {
  const { nav, aiEnabled } = useApp();
  const view = useMedia(draft.media);

  return (
    <button
      type="button"
      className="draft-row"
      onClick={() => nav.push({ view: "detail", draftId: draft.id })}
      data-testid="draft-row"
    >
      <MediaThumb media={draft.media} view={view} />
      <span className="draft-row-text">
        <span className="draft-row-head">
          <strong>{draft.index}本目</strong>
          <DraftStatus draft={draft} aiEnabled={aiEnabled} />
        </span>
        <span className="draft-row-body">{draftExcerpt(draft, aiEnabled)}</span>
        <span className="draft-row-tags">{draft.tags.join(" ")}</span>
      </span>
      <CaretRightIcon size={16} weight="bold" className="row-caret" aria-hidden="true" />
    </button>
  );
}

export function DraftDetail({ draftId }: { draftId: string }) {
  const { state, nav, dispatch, aiEnabled, openPostSheet, saveMedia, saveBusy, postShareBusy } = useApp();
  const [confirm,setConfirm] = useState(false);
  const draft = findDraftIn(state, draftId);
  const media = draft?.media ?? null;
  const view = useMedia(media);
  if (!draft) return <BackHeader title="削除した下書き" onBack={nav.back} />;
  return (
    <>
      <BackHeader title={draft.index + "本目の投稿案"} onBack={nav.back} />
      <main className="screen detail">
        {media && <div className="media">
          <MediaFrame media={media} view={view} missingHint="もう一度撮影してください。" />
          <DeviceSaveStatus media={media} busy={saveBusy} ready={!postShareBusy}
            onSave={() => void saveMedia(draftId)} onSaveByDownload={() => void saveMedia(draftId,"download")} />
        </div>}
        <div className="detail-status"><DraftStatus draft={draft} aiEnabled={aiEnabled} /></div>
        <BodyField draft={draft} />
        <p className="detail-note">{draft.includeDeveloper && "開発者： "}{draft.tags.join(" ")}</p>
        <p className="detail-note">{DISCLAIMER}</p>
        <button className="text-button danger" type="button" disabled={postShareBusy || saveBusy} onClick={() => setConfirm(true)}>下書きを削除</button>
        <Sheet open={confirm} onClose={() => setConfirm(false)} title="この下書きを削除しますか？" description="このページの投稿案と添付を消去します。写真アプリの原本は残ります。">
          <button type="button" className="primary-button" onClick={() => { dispatch({type:"deleteDraft",draftId}); nav.back(); }}>削除する</button>
          <button className="text-button" type="button" onClick={() => setConfirm(false)}>キャンセル</button>
        </Sheet>
      </main>
      <Footer>
        <button type="button" className="primary-button" disabled={!canShareDraft(draft) || saveBusy || postShareBusy} onClick={() => openPostSheet(draft.id)}>
          もう一度ポスト確認
        </button>
      </Footer>
    </>
  );
}
