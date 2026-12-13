export const PAGE_LIMIT = 200;

/** Reject non-progress instead of silently presenting a partial list as complete. */
export class CursorGuard {
  private readonly seen = new Set<string>();
  constructor(initial?: string) {
    if (initial) this.seen.add(initial);
  }

  next(more: boolean, cursor?: string): string | undefined {
    if (!more) return;
    if (!cursor || this.seen.has(cursor))
      throw new Error(
        'Incomplete pagination: missing or repeated page_token. Start again from the original link.',
      );
    if (this.seen.size >= PAGE_LIMIT - 1)
      throw new Error('Page limit exceeded. Narrow the query.');
    this.seen.add(cursor);
    return cursor;
  }
}
