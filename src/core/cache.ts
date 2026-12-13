import { createHash } from 'node:crypto';
import { caller } from './auth/identity.js';
import {
  AuthUtils,
  TokenCacheManager,
  UserContextManager,
} from '../utils/auth/index.js';
import { Config } from '../utils/config.js';

/** Keep only small, short-lived snapshots. Never reuse one across a grant change. */
export class TextCache {
  private readonly entries = new Map<
    string,
    { until: number; value: Promise<string> }
  >();
  constructor(
    private readonly ttl = 60_000,
    private readonly capacity = 12,
  ) {}
  get(parts: unknown[], read: () => Promise<string>, fresh = false) {
    const { identity, authType, configured } = caller();
    if (!configured || this.ttl <= 0) return read();
    const digest = createHash('sha256').update(
      JSON.stringify([identity, ...parts]),
    );
    if (authType === 'user') {
      const ctx = UserContextManager.getInstance();
      const userKey = ctx.hasContext()
        ? ctx.getUserKey()
        : Config.getInstance().feishu.userKey;
      const key = AuthUtils.generateClientKey(userKey);
      const cache = TokenCacheManager.getInstance();
      if (!cache.checkUserTokenStatus(key).isValid) return read();
      const token = cache.getUserToken(key);
      if (!token) return read();
      digest.update(token);
    }
    const key = digest.digest('hex');
    const now = Date.now();
    for (const [id, entry] of this.entries)
      if (entry.until <= now) this.entries.delete(id);
    const hit = this.entries.get(key);
    if (hit && !fresh) return hit.value;
    if (this.entries.size >= this.capacity)
      this.entries.delete(this.entries.keys().next().value!);
    const value = read();
    this.entries.set(key, { until: now + this.ttl, value });
    const discard = () => {
      if (this.entries.get(key)?.value === value) this.entries.delete(key);
    };
    void value.then((text) => {
      if (Buffer.byteLength(text) > 2 * 1024 * 1024) discard();
    }, discard);
    return value;
  }
}

export async function mapLimited<T, R>(
  items: T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      results[index] = await run(items[index]);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(items.length, limit) }, worker),
  );
  return results;
}
