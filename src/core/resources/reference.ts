import { z } from 'zod';
export const kind = z.enum([
  'docx',
  'wiki',
  'sheet',
  'bitable',
  'file',
  'folder',
  'media',
]);
export type Kind = z.infer<typeof kind>;
const paths: Record<string, Kind> = {
  docx: 'docx',
  wiki: 'wiki',
  sheets: 'sheet',
  base: 'bitable',
  file: 'file',
  'drive/folder': 'folder',
};
export function token(value: string) {
  if (!value || !/^[\w-]+$/.test(value))
    throw new Error('Invalid or missing Feishu resource token.');
  return value;
}

export function parseLink(value: string) {
  const url = URL.parse(value);
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    !/(^|\.)(feishu\.cn|larksuite\.com)$/.test(url.hostname)
  )
    throw new Error('Expected an official Feishu or Lark HTTPS link.');
  const match = url.pathname.match(
    /^\/(wiki|docx|sheets|base|file|drive\/folder)\/([\w-]+)\/?$/,
  );
  if (match) return { token: match[2], type: paths[match[1]], url };
  const api = url.pathname.match(
    /^\/open-apis\/drive\/v1\/(medias|files)\/([\w-]+)\/download$/,
  );
  if (api && ['open.feishu.cn', 'open.larksuite.com'].includes(url.hostname))
    return {
      token: api[2],
      type: api[1] === 'files' ? ('file' as const) : ('media' as const),
      url,
    };
  throw new Error('Unsupported resource URL. Use the original Feishu link.');
}

export interface WikiNode {
  obj_type: string;
  obj_token: string;
  title?: string;
  space_id?: string;
}
export async function resolveResource(
  value: string,
  hint: Kind | undefined,
  lookup: (id: string) => Promise<WikiNode>,
) {
  const ref = /^[\w-]+$/.test(value)
    ? { token: token(value), type: hint }
    : parseLink(value);
  if (!ref.type) throw new Error('Specify resourceType for a bare token.');
  const node = ref.type === 'wiki' ? await lookup(ref.token) : undefined;
  const type = node ? kind.parse(node.obj_type) : ref.type;
  if (type === 'wiki')
    throw new Error('Wiki did not resolve to a concrete object.');
  if (hint && hint !== type && hint !== ref.type)
    throw new Error(`Resource type conflict: expected ${hint}, found ${type}.`);
  return {
    type,
    token: token(node ? node.obj_token : ref.token),
    title: node?.title,
    spaceId: node?.space_id,
  };
}
