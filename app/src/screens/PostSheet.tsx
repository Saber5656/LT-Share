import { findDraftIn } from "../app/controller.ts";
import { useMemo, useState } from "react";
import { ArrowSquareOutIcon, CopyIcon, ShareNetworkIcon } from "@phosphor-icons/react";
import { useApp } from "../app/context.ts";
import { useMedia } from "../app/useMedia.ts";
import { PostCounter, Sheet } from "../components/chrome.tsx";
import { mediaNoun } from "../components/media.tsx";
import { canSharePostWithMedia, mediaToFile } from "../lib/deviceShare.ts";
import { canShareDraft, X_POST_LIMIT, composeDraftPost, xWeightedLength, type Draft } from "../lib/draft.ts";
import { buildXAppUrl, buildXIntentUrl, detectMobilePlatform } from "../lib/xIntent.ts";

// "ポスト確認" (FR-08, FR-09): shows exactly what is handed to X.
export function PostSheet() {
  const { nav, state } = useApp();
  const draftId = nav.entry.sheetDraftId;
  const draft = findDraftIn(state, draftId);
  return (
    <Sheet
      open={!!draft}
      onClose={nav.closeSheet}
      title="ポスト確認"
      description="この内容でXの投稿画面を開きます。投稿はXで行います。"
    >
      {draft ? <PostSheetBody key={`${draft.id}:${draft.media?.id ?? "text"}`} draft={draft} /> : null}
    </Sheet>
  );
}

function PostSheetBody({ draft }: { draft: Draft }) {
  const { state, dispatch, goNext, nav, markOpenedInX, shareWithMedia, saveBusy, postShareBusy, postShareResult, showToast } = useApp();
  const text = composeDraftPost(draft);
  const count = xWeightedLength(text);
  const [editing,setEditing] = useState(false);
  const over = count > X_POST_LIMIT || !canShareDraft(draft) || editing;
  const appUrl = buildXAppUrl(text, detectMobilePlatform(navigator));
  const webUrl = buildXIntentUrl(text);
  const openLabel = appUrl ? "Xアプリで開く" : "Xで開く";
  const [copyBusy, setCopyBusy] = useState(false);
  const copyText = async () => {
    if (copyBusy) return;
    setCopyBusy(true);
    try {
      await navigator.clipboard.writeText(text);
      showToast("本文をコピーしました");
    } catch {
      showToast("コピーできませんでした。上の本文を長押ししてコピーしてください");
    } finally {
      setCopyBusy(false);
    }
  };
  const media = draft.media;
  const view = useMedia(media);

  const file = useMemo(
    () => (media && view?.status === "ready" ? mediaToFile(view.blob, media) : null),
    [media, view],
  );
  // Offered only when the browser can share this file together with the text.
  const canShareFile = file !== null && canSharePostWithMedia(file, text);
  const noun = media ? mediaNoun(media.kind) : "";
  const isCurrent = draft.id === state.current.id;
  const shareResult = postShareResult?.draftId === draft.id && postShareResult?.mediaId === media?.id ? postShareResult.result : null;
  const startShare = () => {
    if (!file || !canShareFile || over || postShareBusy || saveBusy) return;
    void shareWithMedia(draft, file);
  };
  const mediaMessage = view?.status === "loading"
    ? `${noun}を準備しています…`
    : view?.status === "missing"
      ? `${noun}を読み込めません。${isCurrent ? `閉じて元の${noun}を選び直してください。` : `本文だけ渡して、Xで元の${noun}を添付してください。`}`
      : !canShareFile
        ? `このブラウザでは${noun}と本文をまとめて共有できません。スマホのSafariやChromeで開くか、本文だけ渡してXで${noun}を添付してください。`
        : `${noun}と本文をまとめて渡します。`;
  const resultMessage = shareResult === "failed"
    ? "共有できませんでした。写真・動画と本文は残っています。もう一度お試しください。"
    : shareResult === "cancelled"
      ? "共有をキャンセルしました。写真・動画と本文はそのままです。"
      : shareResult === "stuck"
        ? "共有結果を確認できませんでした。Xで添付を確認するか、共有画面を閉じてからもう一度お試しください。"
        : shareResult === "shared" && draft.shared
          ? "共有先へ渡しました。Xで写真・動画と本文を確認してから投稿してください。"
          : null;

  const fallbackNeeded = view?.status === "missing"
    || (view?.status === "ready" && !canShareFile)
    || shareResult === "failed" || shareResult === "stuck";
  const textActions = (
    <>
        {over ? (
          <button type="button" className={media ? "secondary-button" : "primary-button"} disabled>
            {media ? (appUrl ? "本文だけでXアプリを開く" : "本文だけでXを開く") : openLabel}
            <ArrowSquareOutIcon size={18} weight="bold" aria-hidden="true" />
          </button>
        ) : (
          <a
            className={media ? "secondary-button" : "primary-button"}
            href={appUrl ?? webUrl}
            target={appUrl ? "_self" : "_blank"}
            rel="noopener noreferrer"
            onClick={() => {
              markOpenedInX(draft.id);
              showToast("Xへの移動を開始しました。投稿内容はXで確認してください");
            }}
          >
            {media ? (appUrl ? "本文だけでXアプリを開く" : "本文だけでXを開く") : openLabel}
            <ArrowSquareOutIcon size={18} weight="bold" aria-hidden="true" />
          </a>
        )}
        {appUrl ? (
          <>
            <p className="hint is-center">{media ? `本文だけ開く場合は、${noun}をXで添付してください。` : "アプリが開かない場合は、本文をコピーしてXに貼り付けるか、ブラウザ版をお使いください。"}</p>
            {over ? (
              <button type="button" className="secondary-button" disabled>{media ? "本文だけでブラウザ版を開く" : "ブラウザ版で開く"}</button>
            ) : (
              <a className="secondary-button" href={webUrl} target="_blank" rel="noopener noreferrer" onClick={() => markOpenedInX(draft.id)}>
                {media ? "本文だけでブラウザ版を開く" : "ブラウザ版で開く"}
              </a>
            )}
          </>
        ) : null}
        <button type="button" className="secondary-button" disabled={copyBusy} onClick={() => void copyText()}>
          <CopyIcon size={18} aria-hidden="true" />
          本文をコピー
        </button>
    </>
  );

  return (
    <div className="handoff">
      {editing ? (
        <textarea className="text-box" aria-label="確認画面の投稿文" value={draft.body} rows={5}
          autoFocus onChange={e => dispatch({type:"setBody",draftId:draft.id,body:e.target.value})} />
      ) : <pre className="post-preview" aria-label="Xに渡す本文">{text}</pre>}
      <button className="inline-action" type="button" disabled={postShareBusy} onClick={() => setEditing(!editing)}>
        {editing ? "編集を終える" : "本文を編集"}
      </button>
      {draft.includeDeveloper ? (
        <p className="hint">「開発者：」の後は、Xで @ を入力して追加できます。</p>
      ) : null}
      <PostCounter count={count} />

      {media ? (
        <div className="attach-note">
          {view?.status === "ready" ? (
            media.kind === "video" ? (
              <video src={`${view.url}#t=0.1`} preload="metadata" muted playsInline aria-hidden="true" />
            ) : (
              <img src={view.url} alt="" draggable={false} />
            )
          ) : (
            <span className="attach-thumb-empty" aria-hidden="true" />
          )}
          <p>{mediaMessage}</p>
        </div>
      ) : null}

      <div className="sheet-actions">
        {media ? (
          <>
            <button type="button" className="primary-button" disabled={over || !canShareFile || postShareBusy || saveBusy} onClick={startShare}>
              <ShareNetworkIcon size={20} weight="bold" aria-hidden="true" />
              {postShareBusy ? "共有画面を開いています…" : `${noun}と本文をXへ`}
            </button>
            {canShareFile ? <p className="hint is-center">次の共有画面でXを選んでください。</p> : null}
            {resultMessage ? <p className="hint" role="status">{resultMessage}</p> : null}
            {view?.status === "missing" && isCurrent ? (
              <button type="button" className="secondary-button" onClick={nav.closeSheet}>{noun}を選び直すために戻る</button>
            ) : null}
          </>
        ) : null}
        {media ? (
          <details className="share-alternatives" open={fallbackNeeded || undefined}>
            <summary>共有できない場合</summary>
            <div className="sheet-actions">{textActions}</div>
          </details>
        ) : textActions}
        {isCurrent && (draft.shared || draft.openedInX) && !editing && <>
          <button type="button" className="secondary-button" disabled={postShareBusy} onClick={() => goNext(true)}>完了して次へ</button>
          <p className="hint is-center">この投稿案と添付を消去します。タグと開発者設定は引き継ぎます。</p>
        </>}
        <button type="button" className="text-button" onClick={nav.closeSheet}>
          閉じる
        </button>
      </div>

      {draft.openedInX ? (
        <p className="hint is-center">Xへの移動を開始しました。実際に開けたか、投稿したかどうかは、このアプリでは分かりません。</p>
      ) : null}
    </div>
  );
}
