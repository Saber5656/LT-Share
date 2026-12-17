import { prepareSummaryImage } from './summaryImage.ts';
import type { AiErrorCode } from './aiErrors.ts';

export type AiInput = { image: Blob; tags: string[]; maxCharacters?: number; signal?: AbortSignal };
export type AiProvider = { generate(input: AiInput): Promise<string> };
export type AiStatus = { available: boolean; provider?: 'cloudflare'; model?: string; upstreamVersion?: number | 'legacy'; reason?: string };
export class AiQuotaError extends Error {
  constructor(message = 'AI usage limit reached') { super(message); this.name = 'AiQuotaError'; }
}
export class AiRequestError extends Error {
  code: AiErrorCode;
  constructor(code: AiErrorCode) { super(code); this.name = 'AiRequestError'; this.code = code; }
}
type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;
export async function loadAiStatus(fetcher: Fetcher = fetch): Promise<AiStatus> {
  try {
    const response = await fetcher('/api/ai/status', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (!response.ok) return { available: false, reason: 'unavailable' };
    const data = await response.json();
    const version = data.upstreamVersion;
    const upstreamMetadata = version === 'legacy' || (Number.isSafeInteger(version) && version > 0) ? { upstreamVersion: version } : {};
    return { available: data.available === true && data.provider === 'cloudflare', provider: data.provider === 'cloudflare' ? data.provider : undefined, model: typeof data.model === 'string' ? data.model : undefined, ...upstreamMetadata, reason: typeof data.reason === 'string' ? data.reason : undefined };
  } catch { return { available: false, reason: 'unavailable' }; }
}
export function createHttpAiProvider(fetcher: Fetcher = fetch, prepare: (blob: Blob, signal?: AbortSignal) => Promise<Blob> = async blob => blob): AiProvider {
  return { async generate({ image, signal, maxCharacters = 100 }) {
    signal?.throwIfAborted();
    if (!Number.isInteger(maxCharacters) || maxCharacters < 20 || maxCharacters > 100) throw new AiRequestError('budget');
    const prepared = await prepare(image, signal);
    signal?.throwIfAborted();
    const form = new FormData(); form.set('image', prepared, 'lt-summary.jpg');
    form.set('maxCharacters', String(maxCharacters));
    let response: Response;
    try {
      response = await fetcher('/api/summary', { method: 'POST', headers: { 'X-LT-Share-Request': 'summary-v1' }, body: form, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(35000)]) : AbortSignal.timeout(35000) });
    } catch (error) {
      signal?.throwIfAborted();
      throw new AiRequestError(error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network');
    }
    if (response.status === 429) throw new AiQuotaError();
    if (!response.ok) throw new AiRequestError(response.status === 422 ? 'unreadable' : response.status === 401 ? 'authentication' : response.status === 504 ? 'timeout' : response.status === 503 ? 'unavailable' : 'invalid_result');
    const data = await response.json().catch(() => { throw new AiRequestError('invalid_result'); });
    if (!data || typeof data.text !== 'string' || !data.text.trim() || Array.from(data.text.trim()).length > (data.budgetApplied === false ? 140 : maxCharacters)) throw new AiRequestError('invalid_result');
    return data.text.trim();
  } };
}
export function getAiProvider(): AiProvider { return createHttpAiProvider(fetch, prepareSummaryImage); }
