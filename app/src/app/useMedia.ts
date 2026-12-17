import { useEffect, useState } from "react";
import type { Media } from "../lib/draft.ts";

export type MediaView =
  | { status: "loading" }
  | { status: "missing" }
  | { status: "ready"; blob: Blob; url: string };

// A file only lives as long as its draft. Revoke display URLs on swap or exit.
export function useMedia(media: Media | null): MediaView | null {
  const file = media?.file;
  const [view, setView] = useState<MediaView | null>(null);
  useEffect(() => {
    if (!file) {
      setView(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setView({ status: "ready", blob: file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);
  if (!media) return null;
  if (!file) return {status: "missing"};
  return view?.status === "ready" && view.blob === file ? view : {status: "loading"};
}
