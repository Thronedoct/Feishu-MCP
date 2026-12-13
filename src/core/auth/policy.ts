import { randomUUID, createHash } from 'node:crypto';
import { caller } from './identity.js';

type Access = 'readonly' | 'readwrite' | 'full';
type Params = Record<string, unknown>;
const previews = new Map<string, { digest: string; expires: number }>();

export function accessMode(): Access {
  const mode = process.env.FEISHU_ACCESS_MODE || 'full';
  if (mode === 'readonly' || mode === 'readwrite' || mode === 'full')
    return mode;
  throw new Error(
    'Invalid FEISHU_ACCESS_MODE. Choose readonly, readwrite or full.',
  );
}
export function destructive(name: string, params: Params) {
  return (
    name.startsWith('delete_') ||
    params.overwrite === true ||
    (params.operation as Params | undefined)?.action === 'delete' ||
    params.action === 'delete'
  );
}
export function permitted(name: string, readOnly: boolean) {
  const mode = accessMode();
  if (mode === 'readonly')
    return readOnly && name !== 'get_feishu_authorization_url';
  return mode === 'full' || !name.startsWith('delete_');
}
function targetId(value: unknown) {
  if (typeof value !== 'string') return;
  if (/^[\w-]+$/.test(value)) return value;
  const path = URL.parse(value)?.pathname;
  return path?.match(
    /^\/(?:wiki|base|sheets|docx|file|drive\/folder)\/([\w-]+)\/?$/,
  )?.[1];
}
function restrictTargets(name: string, params: Params) {
  const raw = process.env.FEISHU_ALLOWED_RESOURCES;
  if (!raw || name === 'get_feishu_auth_status') return;
  const allowed = new Set(
    raw
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean),
  );
  // Never infer a grant from a filename, display name, or an unrelated extra argument.
  const source = params.source as Params | undefined;
  const wiki = params.wikiContext as Params | undefined;
  const targets = Object.entries(params)
    .filter(([key]) =>
      [
        'base',
        'table',
        'spreadsheet',
        'documentId',
        'folderToken',
        'fileToken',
        'mediaId',
        'whiteboardId',
        'resource',
      ].includes(key),
    )
    .map(([, value]) => value)
    .filter(Boolean);
  if (wiki) targets.push(wiki.spaceId);
  if (source) targets.push(source.base);
  if (Array.isArray(params.files))
    targets.push(...params.files.map((f) => f.fileToken));
  if (
    !targets.length ||
    targets.some((value) => !allowed.has(targetId(value) ?? ''))
  ) {
    throw new Error(
      'Resource outside the configured allowlist or tool has no verifiable resource target.',
    );
  }
}

export function checkPolicy(
  name: string,
  readOnly: boolean,
  params: Params,
  confirmation?: string,
) {
  if (
    !permitted(name, readOnly) ||
    (accessMode() === 'readwrite' && destructive(name, params))
  )
    throw new Error('Tool blocked by FEISHU_ACCESS_MODE.');
  restrictTargets(name, params);
  if (
    process.env.FEISHU_CONFIRM_DESTRUCTIVE !== 'true' ||
    !destructive(name, params)
  )
    return;
  if (process.env.NODE_ENV === 'cli' && !process.argv.includes('--stdio')) {
    throw new Error(
      'Confirmation mode requires a persistent MCP session. No changes made.',
    );
  }
  const digest = createHash('sha256')
    .update(JSON.stringify([caller().identity, name, params]))
    .digest('hex');
  const now = Date.now();
  for (const [key, value] of previews)
    if (value.expires <= now) previews.delete(key);
  if (confirmation) {
    if (previews.get(confirmation)?.digest !== digest)
      throw new Error('Confirmation expired or target changed. Preview again.');
    previews.delete(confirmation);
    return;
  }
  if (previews.size >= 256) previews.delete(previews.keys().next().value!);
  const token = randomUUID();
  previews.set(token, { digest, expires: now + 300000 });
  return {
    applied: false,
    action: name,
    targets: params,
    confirmation: token,
    next: 'Request explicit human confirmation. Then repeat identical arguments with confirmation within 5 minutes.',
  };
}
