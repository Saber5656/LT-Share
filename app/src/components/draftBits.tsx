import type { Draft } from "../lib/draft.ts";

// FR-11: the app cannot know whether the user posted, so it never says "投稿済み".
export function DraftStatus({ draft, aiEnabled }: { draft: Draft; aiEnabled: boolean }) {
  return (
    <>
      {draft.shared ? <span className="badge">共有先に渡しました</span> : draft.openedInX ? <span className="badge">Xを開く操作済み</span> : <span className="badge is-muted">未確認</span>}
      {draft.generation === "queued" && <span className="badge is-muted">順番待ち</span>}
      {aiEnabled && draft.generation === "generating" ? <span className="badge is-muted">生成中</span> : null}
      {!draft.body && aiEnabled && (draft.generation === "failed" || draft.generation === "quota") && draft.generationError !== "cancelled" ? (
        <span className="badge is-error">投稿文なし</span>
      ) : null}
    </>
  );
}

export function draftExcerpt(draft: Draft, aiEnabled: boolean): string {
  if (draft.body.trim()) return draft.body;
  if (draft.generationError === "cancelled") return "生成を中止しました。記録は残っています。";
  if (aiEnabled && draft.generation === "generating") return "投稿文を生成しています…";
  if (aiEnabled && (draft.generation === "failed" || draft.generation === "quota")) return "投稿文を作成できませんでした";
  return "（本文なし）";
}
