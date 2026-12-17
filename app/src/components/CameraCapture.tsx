import { useEffect, useRef, useState } from "react";
import { ArrowsClockwiseIcon, CameraRotateIcon, ImagesIcon, XIcon } from "@phosphor-icons/react";
import { Sheet } from "./chrome.tsx";
import type { MediaKind } from "../lib/draft.ts";
import { isNearBlackFrame } from "../lib/summaryImage.ts";

const interruptedMessage = "録画が中断されました。";
const retryRecordingMessage = interruptedMessage + "動画を復元できませんでした。再試行してください。";

/** A live preview avoids delegating capture to the opaque native file-picker camera. */
export function CameraCapture({ kind, onClose, onFile, onLibrary }: {
  kind: MediaKind;
  onClose: () => void;
  onFile: (file: File, interrupted?: boolean) => void;
  onLibrary: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const alive = useRef(false);
  const busy = useRef(false);
  const interrupted = useRef(false);
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [recovering, setRecovering] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [partial, setPartial] = useState<File | null>(null);
  const [dark, setDark] = useState(false);

  const retry = () => {
    interrupted.current = false;
    setRecovering(false); setPartial(null);
    setAttempt(value => value + 1);
  };

  const release = (element: HTMLVideoElement | null) => {
    stream.current?.getTracks().forEach(track => track.stop());
    stream.current = null;
    if (element) element.srcObject = null;
  };
  const cancelRecording = () => {
    const active = recorder.current;
    recorder.current = null;
    if (!active) return;
    active.ondataavailable = active.onstop = active.onerror = null;
    try {
      if (active.state !== "inactive") active.stop();
    } catch { /* Releasing the tracks also ends recording if the browser rejects stop. */ }
  };
  const markInterrupted = () => {
    interrupted.current = true;
    setHidden(document.hidden); setReady(false); setRecording(false); setRecovering(true); setError("");
  };
  const close = () => {
    alive.current = false;
    cancelRecording();
    release(video.current);
    onClose();
  };

  useEffect(() => {
    let cancelled = false;
    alive.current = true;
    setReady(false); setError(""); setDark(false);
    const element = video.current!;
    const fail = (message: string) => {
      if (cancelled) return;
      cancelled = true;
      setError(message); setReady(false); release(element);
    };
    const timer = window.setTimeout(() => fail("カメラの映像を取得できませんでした。他のカメラを閉じて再試行するか、写真・動画を選んでください。"), 15000);
    const loaded = () => {
      if (cancelled || !element.videoWidth || !element.videoHeight) return;
      clearTimeout(timer); setReady(true);
    };
    element.addEventListener("loadeddata", loaded);
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("unsupported");
        if (kind === "video" && typeof MediaRecorder === "undefined") throw new Error("recorder");
        const acquired = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: kind === "video",
        });
        if (cancelled || !alive.current) { acquired.getTracks().forEach(track => track.stop()); return; }
        stream.current = acquired;
        element.srcObject = acquired;
        acquired.getTracks().forEach(track => track.addEventListener("ended", () => {
          if (cancelled || !alive.current) return;
          if (recorder.current) interrupt();
          else fail("カメラやマイクとの接続が切れました。再試行してください。");
        }, { once: true }));
        await element.play();
        loaded();
      } catch (e) {
        const denied = e instanceof DOMException && ["NotAllowedError", "SecurityError"].includes(e.name);
        fail(denied
          ? `カメラ${kind === "video" ? "・マイク" : ""}の許可が必要です。ブラウザの設定で許可して再試行するか、写真・動画を選んでください。`
          : "カメラを起動できませんでした。他のカメラを閉じて再試行するか、写真・動画を選んでください。");
      }
    })();
    function interrupt() {
      const active = recorder.current;
      if (active) {
        cancelled = true;
        clearTimeout(timer);
        markInterrupted();
        try {
          if (active.state !== "inactive") active.stop();
        } catch {
          cancelRecording();
          busy.current = false;
          setWorking(false); setRecovering(false); setError(retryRecordingMessage);
        } finally {
          release(element);
        }
      } else {
        cancelled = true;
        close();
      }
    };
    const visibility = () => {
      setHidden(document.hidden);
      if (document.hidden && !interrupted.current) interrupt();
    };
    document.addEventListener("visibilitychange", visibility);
    if (document.hidden) visibility();
    return () => {
      cancelled = true; alive.current = false; clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibility);
      element.removeEventListener("loadeddata", loaded);
      cancelRecording();
      release(element);
    };
    // Reacquire only for an explicit retry or flip.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, facing, attempt]);

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => setSeconds(value => value + 1), 1000);
    return () => clearInterval(timer);
  }, [recording]);
  useEffect(() => { if (recording && seconds >= 180 && recorder.current?.state === "recording") recorder.current.stop(); }, [recording, seconds]);

  useEffect(() => {
    if (!recovering || hidden) return;
    // Some browsers suspend recorder events in the background. Start waiting on return.
    const recoveryFailed = () => {
      cancelRecording();
      busy.current = false;
      setWorking(false); setRecovering(false); setPartial(null); setError(retryRecordingMessage);
    };
    const timer = window.setTimeout(recoveryFailed, 5000);
    if (!partial) return () => clearTimeout(timer);

    const preview = document.createElement("video");
    const url = URL.createObjectURL(partial);
    preview.muted = true; preview.playsInline = true; preview.preload = "auto";
    preview.onloadeddata = () => {
      if (!preview.videoWidth || !preview.videoHeight) { recoveryFailed(); return; }
      setRecovering(false);
    };
    preview.onerror = recoveryFailed;
    preview.src = url;
    return () => {
      clearTimeout(timer);
      preview.onloadeddata = preview.onerror = null;
      preview.removeAttribute("src"); preview.load();
      URL.revokeObjectURL(url);
    };
  }, [recovering, hidden, partial]);

  useEffect(() => {
    if (!ready || recording || working) return;
    const canvas = document.createElement("canvas");
    canvas.width = 64; canvas.height = 36;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return;
    let consecutive = 0;
    const timer = window.setInterval(() => {
      const preview = video.current;
      if (!preview || preview.readyState < 2) return;
      try {
        context.drawImage(preview, 0, 0, canvas.width, canvas.height);
        const darkFrame = isNearBlackFrame(context.getImageData(0, 0, canvas.width, canvas.height).data);
        consecutive = darkFrame ? consecutive + 1 : 0;
        setDark(consecutive >= 6);
      } catch { /* A preview can become unavailable between the readiness check and draw. */ }
    }, 500);
    return () => clearInterval(timer);
  }, [ready, recording, working]);

  const takePhoto = async () => {
    if (!ready || busy.current || !video.current) return;
    busy.current = true; setWorking(true);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = video.current.videoWidth; canvas.height = video.current.videoHeight;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("canvas");
      context.drawImage(video.current, 0, 0);
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("image")), "image/jpeg", 0.92));
      if (alive.current) onFile(new File([blob], `lt-photo-${Date.now()}.jpg`, { type: "image/jpeg" }));
    } catch { if (alive.current) setError("撮影できませんでした。もう一度お試しください。"); }
    finally { busy.current = false; if (alive.current) setWorking(false); }
  };
  const startRecording = () => {
    if (!ready || busy.current || !stream.current) return;
    busy.current = true;
    try {
      const mime = ["video/mp4", "video/webm;codecs=vp9,opus", "video/webm"].find(value => MediaRecorder.isTypeSupported(value));
      const next = new MediaRecorder(stream.current, mime ? { mimeType: mime } : undefined);
      const chunks: Blob[] = [];
      let bytes = 0;
      let tooLarge = false;
      let failed = false;
      next.ondataavailable = event => {
        if (!alive.current || recorder.current !== next || tooLarge) return;
        bytes += event.data.size;
        if (bytes > 60 * 1024 * 1024) {
          tooLarge = true;
          if (next.state !== "inactive") next.stop();
          if (!interrupted.current) setError("動画が60MBを超えました。短く撮り直すか、写真・動画を選んでください。");
        } else if (event.data.size) chunks.push(event.data);
      };
      next.onerror = () => {
        failed = true;
        if (alive.current && recorder.current === next && !interrupted.current) {
          setError("録画できませんでした。再試行してください。");
        }
      };
      next.onstop = () => {
        if (!alive.current || recorder.current !== next) return;
        cancelRecording();
        busy.current = false; setRecording(false); setWorking(false); setDark(false);
        // The stop event can precede visibilitychange or the track's ended event.
        const lostTrack = next.stream.getTracks().some(track => track.readyState === "ended");
        if ((document.hidden || lostTrack) && !interrupted.current) {
          markInterrupted();
          release(video.current);
        }
        if (tooLarge || !chunks.length || (failed && !interrupted.current)) {
          if (interrupted.current) { setRecovering(false); setError(retryRecordingMessage); }
          else if (!tooLarge) setError("録画できませんでした。再試行してください。");
          return;
        }
        const type = next.mimeType || chunks[0]!.type || "video/webm";
        const file = new File(chunks, `lt-video-${Date.now()}.${type.includes("mp4") ? "mp4" : "webm"}`, { type });
        if (interrupted.current) setPartial(file);
        else onFile(file);
      };
      recorder.current = next;
      next.start(1000); setSeconds(0); setRecording(true);
    } catch { recorder.current = null; busy.current = false; setError("このブラウザでは録画を開始できません。写真・動画を選んでください。"); }
  };
  const chooseLibrary = () => {
    release(video.current);
    onLibrary(); // Preserve synchronous user activation for the file picker.
  };

  return <Sheet open onClose={close} title={kind === "photo" ? "写真を撮る" : "動画を撮る"}>
    <div className="camera-capture">
      <div className="camera-toolbar">
        <button type="button" className="text-button" onClick={close}><XIcon size={20} aria-hidden="true" />閉じる</button>
        <button type="button" className="text-button" disabled={recording || working || recovering || !!partial} onClick={() => setFacing(value => value === "environment" ? "user" : "environment")} aria-label="カメラを切り替える"><CameraRotateIcon size={24} aria-hidden="true" /></button>
      </div>
      <div className="camera-preview">
        <video ref={video} autoPlay playsInline muted aria-label="カメラの映像" />
        {!ready && !error && !recovering && !partial ? <p className="camera-loading" role="status">カメラを起動しています…</p> : null}
        {recording ? <span className="camera-timer" role="status">録画中 {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</span> : null}
      </div>
      {error ? <div className="camera-error" role="alert"><p>{error}</p><button type="button" className="outline-button" onClick={retry} disabled={recording || working || recovering}><ArrowsClockwiseIcon size={18} aria-hidden="true" />再試行</button></div> : null}
      {recovering ? <p role="status">{interruptedMessage} 動画を確認しています…</p> : null}
      {!hidden && !recovering && partial ? <div>
        <p role="status">{interruptedMessage} 中断前の動画を使えます。要約するには取り込み後に「投稿文をつくる」を押してください。</p>
        <button type="button" className="primary-button" onClick={() => { if (alive.current && !document.hidden) { alive.current = false; onFile(partial, true); } }}>中断前の動画を使う</button>
        <button type="button" className="outline-button" onClick={retry}>破棄して撮り直す</button>
      </div> : null}
      {ready && dark && !recording && !working ? <div>
        <p role="status">カメラの映像が暗い状態が続いています。レンズや照明を確認してください。</p>
        <button type="button" className="outline-button" onClick={retry}>カメラを再起動</button>
      </div> : null}
      {!recovering && !partial ? <button type="button" className={`primary-button camera-shutter${recording ? " is-recording" : ""}`} disabled={!ready || working} onClick={kind === "photo" ? () => void takePhoto() : recording ? () => { setWorking(true); if (recorder.current?.state === "recording") recorder.current.stop(); } : startRecording}>
        {working ? "取り込み中…" : kind === "photo" ? "撮影する" : recording ? "録画を停止" : "録画を開始"}
      </button> : null}
      {kind === "video" ? <p className="hint is-center">最大3分・60MB。画面を離れると録画が中断されます。</p> : null}
      <button type="button" className="outline-button library-button" disabled={recording || working || recovering || !!partial} onClick={chooseLibrary}><ImagesIcon size={20} aria-hidden="true" />写真・動画を選ぶ</button>
    </div>
  </Sheet>;
}
