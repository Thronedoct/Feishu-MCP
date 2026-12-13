import { parseLink, token } from '../../core/resources/reference.js';
import { documentText } from '../document/toolApi/documentToolApi.js';
import { z } from 'zod';
import {
  kind,
  resolveResource,
  type Kind,
} from '../../core/resources/reference.js';
import { caller } from '../../core/auth/identity.js';
import { CursorGuard } from '../../core/pagination.js';
import { targetId, sheetRange } from '../../utils/tableReference.js';
import { Config } from '../../utils/config.js';
import { enabledModules } from '../enabled.js';
import { tableTool } from '../tableTools.js';
import { isFile, type Page } from '../bitable/records.js';
import type { FeishuApiService as Api } from '../../services/feishuApiService.js';

const target = {
  resource: z
    .string()
    .trim()
    .min(1)
    .describe(
      'Original Feishu URL including table, view, sheet and range, or token with resourceType.',
    ),
  resourceType: kind.optional(),
};
const options = {
  ...target,
  sheetId: z.string().optional(),
  tableId: z.string().optional(),
  viewId: z.string().optional(),
  range: z.string().optional().describe('A bounded A1 range, e.g. A1:H32.'),
  fieldNames: z.array(z.string().min(1)).min(1).max(100).optional(),
  pageSize: z.number().int().min(1).max(100).default(20),
  pageToken: z.string().min(1).optional(),
};
type Query = z.output<z.ZodObject<typeof options>>;
type Ref = Awaited<ReturnType<typeof resolveResource>>;
const modules: Record<Exclude<Kind, 'wiki'>, string> = {
  sheet: 'sheets',
  bitable: 'bitable',
  docx: 'document',
  folder: 'document',
  file: 'transfer',
  media: 'transfer',
};
const mode = z.enum(['summary', 'compact', 'text', 'raw']).default('compact');
type Mode = z.infer<typeof mode>;

function requireModule(module: string) {
  const cfg = Config.getInstance();
  if (
    !enabledModules(cfg.features.enabledModules, cfg.feishu.authType).includes(
      module,
    )
  )
    throw new Error(`Enable the ${module} module for this resource.`);
}

async function identify(p: Pick<Query, 'resource' | 'resourceType'>, api: Api) {
  const ref = await resolveResource(p.resource, p.resourceType, (id) =>
    api.resources.wiki(id),
  );
  return {
    ...ref,
    requiredModule: modules[ref.type],
    tableId: targetId(p.resource, 'table'),
    viewId: targetId(p.resource, 'view'),
    sheetId: targetId(p.resource, 'sheet'),
    range: URL.parse(p.resource)?.searchParams.get('range') ?? undefined,
    nextTool: ['bitable', 'sheet'].includes(ref.type)
      ? 'inspect_feishu_table'
      : 'read_feishu_resource',
  };
}

function page<T>(
  items: T[],
  more: boolean,
  next: string | undefined,
  previous?: string,
  total?: number,
) {
  const nextCursor = new CursorGuard(previous).next(more, next);
  return {
    items,
    total,
    returned: items.length,
    hasMore: more,
    nextCursor,
    complete:
      !more && !previous && (total === undefined || total === items.length),
  };
}
function boundedRange(p: Query, id: string, sample: boolean) {
  const params = URL.parse(p.resource)?.searchParams.getAll('range') ?? [];
  if (p.range) params.push(p.range);
  const ranges = new Set(
    params.map((r) =>
      sheetRange(p.resource, r.includes('!') ? r : id + '!' + r),
    ),
  );
  if (ranges.size > 1)
    throw new Error('Conflicting ranges in the link and arguments.');
  const range = [...ranges][0] ?? id + '!A1:Z' + (sample ? 6 : p.pageSize);
  const match =
    /^([\w-]+)!([A-Z]{1,3})([1-9]\d{0,6})(?::([A-Z]{1,3})([1-9]\d{0,6}))?$/.exec(
      range,
    );
  if (!match || match[1] !== id)
    throw new Error('Supply a bounded A1 range on the selected sheet.');
  const col = (s: string) =>
    [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
  const width = col(match[4] ?? match[2]) - col(match[2]) + 1;
  const height = Number(match[5] ?? match[3]) - Number(match[3]) + 1;
  if (
    width < 1 ||
    width > 100 ||
    height < 1 ||
    height > 500 ||
    width * height > 5000
  )
    throw new Error(
      'Read at most 500 rows, 100 columns and 5000 cells at a time.',
    );
  return range;
}

async function table(
  p: Query,
  ref: Ref,
  api: Api,
  format: Mode,
  inspect = false,
) {
  if (ref.type === 'sheet') {
    const { sheets } = (await api.listSheets(ref.token)) as {
      sheets: { sheet_id: string; title: string; grid_properties?: unknown }[];
    };
    const id =
      targetId(p.resource, 'sheet', p.sheetId) ??
      (sheets.length === 1 ? sheets[0].sheet_id : undefined);
    if (!id) return { sheets, requires: 'sheetId' };
    const sheet = sheets.find((s) => s.sheet_id === id);
    if (!sheet) throw new Error('Sheet ID not present in this spreadsheet.');
    const range = boundedRange(p, id, inspect);
    const data = (await api.readSheetCells(
      ref.token,
      range,
      'FormattedValue',
      'FormattedString',
    )) as { valueRange: { values: unknown[][] } };
    const rows = data.valueRange.values ?? [];
    const info = {
      sheet,
      range,
      scope: 'range',
      returned: rows.length,
      headers: rows[0],
    };
    if (inspect) return { ...info, sample: rows.slice(1, 6) };
    if (format === 'summary')
      return {
        ...info,
        nonemptyRows: rows.filter((row) =>
          row.some((v) => v != null && v !== ''),
        ).length,
      };
    if (format === 'raw') return { ...info, data };
    return {
      ...info,
      values:
        format === 'text' ? rows.map((row) => row.join('\t')).join('\n') : rows,
    };
  }
  if (ref.type !== 'bitable')
    throw new Error('Expected a spreadsheet or Base.');
  const id = targetId(p.resource, 'table', p.tableId);
  if (!id) {
    const tables = (await api.listBitableTables(
      ref.token,
      p.pageSize,
      p.pageToken,
    )) as {
      items: unknown[];
      has_more: boolean;
      page_token?: string;
      total?: number;
    };
    return {
      ...page(
        tables.items ?? [],
        tables.has_more,
        tables.page_token,
        p.pageToken,
        tables.total,
      ),
      requires: 'tableId',
    };
  }
  const viewId = targetId(p.resource, 'view', p.viewId);
  const data = (await api.searchBitableRecords(ref.token, id, {
    pageSize: inspect ? Math.min(p.pageSize, 5) : p.pageSize,
    pageToken: p.pageToken,
    fieldNames: p.fieldNames,
    viewId,
    automaticFields: false,
    maxPages: 1,
    mode: format === 'text' ? 'compact' : format,
  })) as Page & { complete?: boolean; returnedRecords?: number };
  const meta = {
    tableId: id,
    viewId,
    total: data.total,
    returned: data.returnedRecords ?? data.items?.length ?? 0,
    complete:
      data.complete ??
      (!p.pageToken && !data.has_more && data.total === data.items?.length),
    hasMore: data.has_more,
    nextCursor: new CursorGuard(p.pageToken).next(
      data.has_more,
      data.page_token,
    ),
  };
  if (inspect)
    return {
      ...meta,
      fields: await api.listBitableFields(ref.token, id, 100),
      sample: data.items,
    };
  if (format === 'text')
    return {
      ...meta,
      text: data.items?.map((r) => JSON.stringify(r.fields)).join('\n'),
    };
  return { ...data, ...meta };
}

async function listing(p: Query, ref: Ref, api: Api, attachmentsOnly: boolean) {
  if (ref.type === 'folder') {
    const result = await api.getFolderFileList(
      ref.token,
      'EditedTime',
      'DESC',
      p.pageToken,
      p.pageSize,
    );
    const files = (result.files ?? []).filter(
      (f: { type: string }) => !attachmentsOnly || f.type === 'file',
    );
    const items = attachmentsOnly
      ? files.map((file: { name: string; token: string }) => ({
          name: file.name,
          fileToken: file.token,
          resourceType: 'file',
        }))
      : files;
    return page(items, !!result.has_more, result.next_page_token, p.pageToken);
  }
  if (ref.type === 'docx') {
    const blocks = await api.resources.blocks(
      ref.token,
      p.pageSize,
      p.pageToken,
    );
    const items = attachmentsOnly
      ? blocks.items
          .filter((b) => b.file || b.image)
          .map((b) => ({
            blockId: b.block_id,
            fileToken: (b.file ?? b.image)?.token,
            fileName: b.file?.name,
            resourceType: 'media',
          }))
      : blocks.items;
    return page<unknown>(
      items,
      blocks.has_more,
      blocks.page_token,
      p.pageToken,
    );
  }
  if (ref.type === 'bitable') {
    const data = (await table(p, ref, api, 'raw')) as Page;
    if (!data.items || !targetId(p.resource, 'table', p.tableId)) return data;
    const files = data.items.flatMap((row) =>
      Object.entries(row.fields).flatMap(([field, v]) =>
        Array.isArray(v)
          ? v.filter(isFile).map((f) => ({
              recordId: row.record_id,
              field,
              fileName: f.name,
              fileToken: f.url || f.file_token,
              resourceType: 'media',
              size: f.size,
            }))
          : [],
      ),
    );
    return {
      ...page(files, data.has_more, data.page_token, p.pageToken),
      recordsScanned: data.items.length,
    };
  }
  throw new Error(
    'List attachments from a docx, a Drive folder or a Base attachment field.',
  );
}

export const resourceTools = [
  tableTool(
    'inspect_feishu_resource',
    'Identify a Feishu link, resolve Wiki nodes and preserve table, view and sheet choices. No proof of download permission.',
    target,
    true,
    identify,
  ),
  tableTool(
    'inspect_feishu_table',
    'Inspect sheets, dimensions, Base fields and a small sample. Select a table or sheet if prompted.',
    options,
    true,
    async (p, api) => {
      const ref = await identify(p, api);
      requireModule(ref.requiredModule);
      return table(p, ref, api, 'compact', true);
    },
  ),
  tableTool(
    'list_feishu_attachments',
    'List embedded media, Base attachments or Drive files. For standalone children of a Wiki node, set wikiChildren=true. Continue with nextCursor even on empty filtered pages.',
    { ...options, wikiChildren: z.boolean().default(false) },
    true,
    async (p, api) => {
      if (p.wikiChildren) {
        requireModule('document');
        const link =
          p.resourceType === 'wiki' && /^[\w-]+$/.test(p.resource)
            ? { type: 'wiki', token: token(p.resource) }
            : parseLink(p.resource);
        if (link.type !== 'wiki') throw new Error('Pass the parent Wiki link.');
        const { space_id } = await api.resources.wiki(link.token);
        if (!space_id) throw new Error('Wiki space is unavailable.');
        const child = await api.resources.children(
          space_id,
          link.token,
          Math.min(p.pageSize, 50),
          p.pageToken,
        );
        const files = child.items
          .filter((n) => n.obj_type === 'file')
          .map((n) => ({
            fileToken: n.obj_token,
            fileName: n.title,
            resourceType: 'file',
          }));
        return {
          ...page(files, child.has_more, child.page_token, p.pageToken),
          nodesScanned: child.items.length,
        };
      }
      const ref = await identify(p, api);
      requireModule(ref.requiredModule);
      return listing(p, ref, api, true);
    },
  ),
  tableTool(
    'check_feishu_access',
    'Check the active identity and a specific resource permission without writing. View or export does not prove download permission.',
    {
      ...target,
      action: z
        .enum([
          'view',
          'edit',
          'share',
          'comment',
          'export',
          'copy',
          'print',
          'manage_public',
        ])
        .default('view'),
    },
    true,
    async (p, api) => {
      const ref = await identify(p, api);
      if (ref.type === 'folder' || ref.type === 'media')
        throw new Error('Check the parent document permission instead.');
      return {
        authType: caller().authType,
        type: ref.type,
        action: p.action,
        allowed: await api.resources.access(ref.token, ref.type, p.action),
      };
    },
  ),
  tableTool(
    'read_feishu_resource',
    'Read a Feishu URL. Sheets use bounded ranges, Base and folders use pageToken, file and docx text use offset. Follow nextCursor or nextOffset. File previews are text only. For visuals or editing use download_feishu_attachments and host tools.',
    {
      ...options,
      mode,
      ocr: z
        .boolean()
        .default(false)
        .describe(
          'Optional local fallback for scanned PDFs, only when requested.',
        ),
      fresh: z.boolean().default(false),
      version: z.string().optional(),
      offset: z.number().int().nonnegative().default(0),
      limit: z.number().int().min(1).max(32000).default(8000),
    },
    true,
    async (p, api) => {
      const ref = await identify(p, api);
      requireModule(ref.requiredModule);
      if (ref.type === 'sheet' || ref.type === 'bitable')
        return table(p, ref, api, p.mode);
      if (ref.type === 'file' || ref.type === 'media') {
        const extra =
          URL.parse(p.resource)?.searchParams.get('extra') ?? undefined;
        const result = await api.readAttachment(
          ref.token,
          extra,
          p.offset,
          p.limit,
          ref.type,
          { ocr: p.ocr, version: p.version, fresh: p.fresh },
        );
        return p.mode === 'summary'
          ? { total: result.total, type: ref.type }
          : result;
      }
      if (ref.type === 'folder' || p.mode === 'raw')
        return listing(p, ref, api, false);
      if (p.mode === 'summary')
        return api.getDocumentInfo(ref.token, 'document');
      const text = await documentText.get(
        ['docx', ref.token],
        () => api.getDocumentContent(ref.token),
        p.offset === 0,
      );
      const end = Math.min(text.length, p.offset + p.limit);
      return {
        text: text.slice(p.offset, end),
        total: text.length,
        nextOffset: end < text.length ? end : null,
      };
    },
  ),
];
