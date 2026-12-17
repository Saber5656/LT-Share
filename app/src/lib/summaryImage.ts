/** A reduced copy for inference. The original File stays with its draft. */
export function fitSummaryImage(width: number, height: number): { width: number; height: number } {
  if (!(width > 0 && height > 0)) throw new Error('Invalid image size');
  const scale = Math.min(1, 1600 / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Keep endpoints inside the playable range; short clips still get a middle/end view. */
export function videoSampleTimes(duration: number): number[] {
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Video duration unavailable');
  const count = Math.min(12, Math.max(3, Math.ceil(duration / 5) + 1));
  const end = duration - Math.min(0.05, duration / 10);
  return Array.from({length:count}, (_, index) => end * index / (count - 1));
}

/** Conservative: even small dim highlights can be slide text, so retain them. */
export function isNearBlackFrame(pixels: Uint8ClampedArray): boolean {
  let total = 0, peak = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const luminance = 0.2126 * pixels[i]! + 0.7152 * pixels[i + 1]! + 0.0722 * pixels[i + 2]!;
    total += luminance; peak = Math.max(peak, luminance);
  }
  return pixels.length === 0 || (total / (pixels.length / 4) < 5 && peak < 16);
}

function waitForMedia(element: HTMLMediaElement | HTMLImageElement, event: string, start: () => void, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const finish = (error?: unknown) => {
      clearTimeout(timer);
      element.removeEventListener(event, ready);
      element.removeEventListener('error', failed);
      signal.removeEventListener('abort', aborted);
      if (error) reject(error); else resolve();
    };
    const ready = () => finish();
    const failed = () => finish(new Error('This media cannot be read'));
    const aborted = () => finish(signal.reason);
    const timer = setTimeout(() => finish(new Error('Media preview timed out')), 15000);
    element.addEventListener(event, ready, {once:true});
    element.addEventListener('error', failed, {once:true});
    signal.addEventListener('abort', aborted, {once:true});
    try { signal.throwIfAborted(); start(); } catch (error) { finish(error); }
  });
}

function encode(canvas: HTMLCanvasElement, quality: number, signal: AbortSignal): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const abort = () => { signal.removeEventListener('abort', abort); reject(signal.reason); };
    signal.addEventListener('abort', abort, {once:true});
    if (signal.aborted) { abort(); return; }
    try {
      canvas.toBlob(value => {
        signal.removeEventListener('abort', abort);
        if (signal.aborted) reject(signal.reason);
        else if (value) resolve(value);
        else reject(new Error('Image conversion failed'));
      }, 'image/jpeg', quality);
    } catch (error) { signal.removeEventListener('abort', abort); reject(error); }
  });
}

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Image conversion unavailable');
  return ctx;
}
function timestamp(seconds: number): string {
  const tenths = Math.floor(seconds * 10);
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2,'0')}.${tenths % 10}`;
}

function frameSignature(pixels: Uint8ClampedArray, width: number, height: number) {
  const grid = 24;
  const colors = new Uint8Array(grid * grid * 3);
  let low = 255, high = 0;
  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      const offset = (Math.floor((y + 0.5) * height / grid) * width + Math.floor((x + 0.5) * width / grid)) * 4;
      const r = pixels[offset]!, g = pixels[offset + 1]!, b = pixels[offset + 2]!;
      const sample = (y * grid + x) * 3;
      colors[sample] = r; colors[sample + 1] = g; colors[sample + 2] = b;
      const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      low = Math.min(low, luminance); high = Math.max(high, luminance);
    }
  }
  return { colors, contrast: high - low };
}

function colorDistance(first: Uint8Array, second: Uint8Array): number {
  let total = 0;
  for (let i = 0; i < first.length; i++) total += Math.abs(first[i]! - second[i]!);
  return total / first.length;
}

// A coarse colour match alone cannot distinguish two snippets of code.
// Fingerprint the decoded frame locally without retaining extra frame buffers.
function frameFingerprint(pixels: Uint8ClampedArray) {
  const rgba = new Uint32Array(pixels.buffer, pixels.byteOffset, pixels.byteLength / 4);
  let hash = 2166136261;
  for (let i = 0; i < rgba.length; i++) hash = Math.imul(hash ^ rgba[i]!, 16777619);
  return hash;
}

async function videoSheet(video: HTMLVideoElement, signal: AbortSignal): Promise<Blob> {
  // MediaRecorder WebM often has no duration metadata. Seeking to its end lets
  // the decoder determine the real bound, without assuming it is a short clip.
  if (!Number.isFinite(video.duration)) {
    await waitForMedia(video, 'seeked', () => { video.currentTime = 1e10; }, signal);
  }
  const times = videoSampleTimes(video.duration);
  const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
  if (!(video.videoWidth > 0 && video.videoHeight > 0)) throw new Error('Invalid video size');
  const width = Math.max(1, Math.round(video.videoWidth * scale));
  const height = Math.max(1, Math.round(video.videoHeight * scale));
  const labelHeight = 28, columns = Math.min(3, times.length);
  const sheet = document.createElement('canvas');
  sheet.width = width * columns; sheet.height = (height + labelHeight) * Math.ceil(times.length / columns);
  const ctx = context(sheet); ctx.fillStyle = '#fff'; ctx.fillRect(0,0,sheet.width,sheet.height);
  const frame = document.createElement('canvas'); frame.width = width; frame.height = height;
  const frameContext = context(frame);
  const bestFrame = document.createElement('canvas'); bestFrame.width = width; bestFrame.height = height;
  const bestContext = context(bestFrame);
  const selected: Uint8Array[] = [];
  const fingerprints = new Set<number>();
  let kept = 0;
  // Probe between the original anchors, then keep at most one new scene per anchor.
  for (const [index, anchor] of times.entries()) {
    const probes = [anchor];
    if (index > 0) {
      const gap = anchor - times[index - 1]!;
      probes.unshift(anchor - gap / 2);
      if (video.duration <= 30) probes.splice(1, 0, anchor - gap / 4);
    }
    if (video.duration <= 30 && index + 1 < times.length) {
      probes.push(anchor + (times[index + 1]! - anchor) / 4);
    }
    let best: { time: number; score: number; colors: Uint8Array; fingerprint: number } | undefined;
    for (const time of probes) {
      signal.throwIfAborted();
      if (Math.abs(video.currentTime - time) > 0.001) {
        await waitForMedia(video, 'seeked', () => { video.currentTime = time; }, signal);
      }
      frameContext.drawImage(video, 0, 0, width, height);
      const pixels = frameContext.getImageData(0, 0, width, height).data;
      if (isNearBlackFrame(pixels)) continue;
      const { colors, contrast } = frameSignature(pixels, width, height);
      const change = selected.reduce((closest, prior) => Math.min(closest, colorDistance(colors, prior)), 255);
      // Compare every probe, including localized text changes between anchors.
      // Coarse colours rank scenes but never exclude them.
      const fingerprint = frameFingerprint(pixels);
      if (fingerprints.has(fingerprint)) continue;
      const score = Math.min(change, 40) + contrast / 32 - (time === anchor ? 0 : 1);
      if (best && best.score >= score) continue;
      best = { time, score, colors, fingerprint };
      bestContext.drawImage(frame, 0, 0);
    }
    if (!best) continue;
    const x = (kept % columns) * width, y = Math.floor(kept / columns) * (height + labelHeight);
    ctx.drawImage(bestFrame, x, y);
    ctx.fillStyle = '#000'; ctx.font = '18px sans-serif';
    ctx.fillText(`${kept + 1}  ${timestamp(best.time)}`, x + 8, y + height + 20);
    selected.push(best.colors);
    fingerprints.add(best.fingerprint);
    kept++;
  }
  if (!kept) throw new Error('No readable video frames');
  const output = document.createElement('canvas');
  output.width = width * Math.min(columns, kept);
  output.height = (height + labelHeight) * Math.ceil(kept / columns);
  context(output).drawImage(sheet,0,0);
  // Bound payload size without ever sending the original video.
  for (const quality of [0.85, 0.7, 0.55]) {
    const blob = await encode(output,quality,signal);
    if (blob.size <= 3 * 1024 * 1024) return blob;
  }
  throw new Error('Image is too large');
}

export async function prepareSummaryImage(blob: Blob, abortSignal?: AbortSignal): Promise<Blob> {
  const signal = abortSignal ? AbortSignal.any([abortSignal, AbortSignal.timeout(60000)]) : AbortSignal.timeout(60000);
  signal.throwIfAborted();
  const url = URL.createObjectURL(blob);
  const element = blob.type.startsWith('video/') ? document.createElement('video') : new Image();
  try {
    if (element instanceof HTMLVideoElement) {
      element.muted = true; element.playsInline = true; element.preload = 'auto';
      await waitForMedia(element, 'loadeddata', () => { element.src = url; }, signal);
      return await videoSheet(element,signal);
    }
    await waitForMedia(element, 'load', () => { element.src = url; }, signal);
    const size = fitSummaryImage(element.naturalWidth,element.naturalHeight);
    const canvas = document.createElement('canvas'); canvas.width = size.width; canvas.height = size.height;
    context(canvas).drawImage(element,0,0,size.width,size.height);
    const result = await encode(canvas,0.85,signal);
    if (result.size > 3 * 1024 * 1024) throw new Error('Image is too large');
    return result;
  } finally {
    if (element instanceof HTMLVideoElement) { element.pause(); element.removeAttribute('src'); element.load(); }
    else element.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}
