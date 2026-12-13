import axios, { type AxiosRequestConfig } from 'axios';
import { setTimeout as sleep } from 'node:timers/promises';

export const AUTH_TIMEOUT = 10_000;
const transient = new Set([429, 502, 503, 504, 99991400]);
const network = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'ECONNABORTED',
  'EAI_AGAIN',
]);

export function isTransient(error: unknown) {
  if (!axios.isAxiosError(error)) return false;
  return (
    network.has(error.code ?? '') ||
    transient.has(error.response?.status ?? 0) ||
    transient.has(Number(error.response?.data?.code))
  );
}

/** Only known reads can be replayed. Never replay an ambiguous write or a rotated refresh token. */
export async function sendRequest<T>(options: AxiosRequestConfig) {
  const read =
    options.method === 'GET' ||
    (options.method === 'POST' &&
      /\/records\/search(?:\?|$)/.test(options.url ?? ''));
  const budget = options.responseType === 'stream' ? 45_000 : 25_000;
  const deadline = Date.now() + budget;
  for (let attempt = 0; ; attempt++) {
    const remaining = Math.max(1, deadline - Date.now());
    try {
      const response = await axios<T>({
        ...options,
        timeout: remaining,
        signal: AbortSignal.timeout(remaining),
      });
      const code = (response.data as { code?: number })?.code;
      if (
        !(
          read &&
          code === 99991400 &&
          attempt < 2 &&
          deadline - Date.now() > 1000
        )
      )
        return response;
    } catch (error) {
      if (
        !read ||
        attempt >= 2 ||
        !isTransient(error) ||
        deadline - Date.now() < 1000
      )
        throw error;
      const res = axios.isAxiosError(error) ? error.response : undefined;
      const retryAfter = res?.headers['retry-after'];
      if (retryAfter != null) {
        const wait = Number(retryAfter) * 1000;
        if (
          !Number.isFinite(wait) ||
          wait < 0 ||
          wait > 3000 ||
          wait >= deadline - Date.now()
        )
          throw error;
        res?.data?.destroy?.();
        await sleep(wait);
        continue;
      }
      res?.data?.destroy?.();
    }
    await sleep(200 * 2 ** attempt + Math.random() * 100);
  }
}
