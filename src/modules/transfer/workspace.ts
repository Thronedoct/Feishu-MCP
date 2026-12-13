import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

const transfers = new Set([
  'download_feishu_attachments',
  'download_feishu_table_export',
  'import_feishu_table_file',
  'upload_and_bind_image_to_block',
]);

// AstrBot owns the workspace. The server only sees a private, short-lived
// directory created by the local plugin, never a destination supplied by AI.
const currentTransfer = new AsyncLocalStorage<string>();
export const bridgeEnabled = () =>
  process.env.FEISHU_WORKSPACE_BRIDGE === 'true';

export function transferSchema(name: string, schema: z.AnyZodObject) {
  if (!bridgeEnabled() || !transfers.has(name)) return schema;
  return schema.extend({
    workspaceTransfer: z.string().regex(/^astrbot-[a-f0-9]{32}$/),
  });
}

export function withTransfer<T>(id: string | undefined, run: () => T): T {
  return id ? currentTransfer.run(id, run) : run();
}

export async function fileRoot(): Promise<string> {
  const base = path.resolve(process.env.FEISHU_FILE_ROOT || 'feishu-files');
  if (!bridgeEnabled()) {
    await mkdir(base, { recursive: true, mode: 0o700 });
    return realpath(base);
  }
  const id = currentTransfer.getStore();
  if (!id)
    throw new Error('This transfer requires the AstrBot workspace plugin.');
  const stage = path.join(await realpath(base), id);
  if ((await realpath(stage)) !== stage || !(await stat(stage)).isDirectory())
    throw new Error('Invalid AstrBot transfer directory.');
  return stage;
}

export async function importPath(localPath: string): Promise<string> {
  const root = await fileRoot();
  const resolved = await realpath(path.resolve(root, localPath));
  const relative = path.relative(root, resolved);
  if (
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  )
    throw new Error('File must be inside FEISHU_FILE_ROOT.');
  return resolved;
}
