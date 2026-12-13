import { targetId } from '../../utils/tableReference.js';
import { isFile, type Page } from '../bitable/records.js';
import { BaseSchema, TableIdSchema } from '../bitable/schemas.js';
import type { Attachment } from './FeishuTransferService.js';
import { z } from 'zod';
import { tableTool } from '../tableTools.js';
const kind = z.enum(['sheet', 'bitable']);
const downloadInput = {
  fileToken: z
    .string()
    .trim()
    .min(1)
    .describe(
      'Wiki /wiki/ link or file obj_token, Drive /file/ link or token, document file.token, Base file_token or official download URL.',
    ),
  resourceType: z
    .enum(['file', 'media'])
    .optional()
    .describe(
      'Use file for standalone Drive files and Wiki obj_type=file (obj_token, never node_token). Use media for embedded files or images. Links resolve automatically.',
    ),
  extra: z
    .string()
    .optional()
    .describe('Raw Base media permission JSON, without URL encoding.'),
};
export const transferTools = [
  tableTool(
    'download_feishu_attachments',
    'Download up to 30 original attachments for host file tools, vision or analysis. Use each returned localPath. For Wiki files pass resourceType=file and obj_token. Pass files OR source with the original Base URL and attachment field. Online docs need export.',
    {
      files: z
        .array(
          z.object({
            ...downloadInput,
            fileName: z
              .string()
              .min(1)
              .describe(
                'Unique local filename with the original extension, no directories.',
              ),
          }),
        )
        .min(1)
        .max(30)
        .optional(),
      source: z
        .object({
          base: BaseSchema,
          tableId: TableIdSchema,
          viewId: z.string().min(1).optional(),
          field: z.string().trim().min(1),
          recordIds: z.array(z.string().min(1)).min(1).max(30).optional(),
          pageSize: z.number().int().min(1).max(30).default(10),
          pageToken: z.string().min(1).optional(),
          maxPages: z.number().int().min(1).max(20).default(1),
        })
        .optional(),
      retryIndices: z
        .array(z.number().int().nonnegative())
        .nonempty()
        .max(30)
        .optional()
        .describe(
          'Retry these zero-based positions from the identical files list. Not available with a mutable Base source.',
        ),
      onConflict: z.enum(['fail', 'rename']).optional(),
    },
    false,
    async ({ files, source, onConflict, retryIndices }, api) => {
      if (!!files === !!source)
        throw new Error('Pass exactly one of files or source.');
      if (retryIndices) {
        if (
          !files ||
          new Set(retryIndices).size !== retryIndices.length ||
          retryIndices.some((i) => i >= files.length)
        )
          throw new Error(
            'Pass distinct retryIndices and the identical original files list.',
          );
        const result = await api.downloadAttachments(
          retryIndices.map((i) => files[i]),
          onConflict === 'rename',
        );
        return {
          ...result,
          retryIndices: result.retryIndices.map((i) => retryIndices[i]),
        };
      }
      if (files) return api.downloadAttachments(files, onConflict === 'rename');
      const {
        base,
        tableId,
        viewId,
        field,
        recordIds,
        pageSize,
        pageToken,
        maxPages,
      } = source!;
      const table = targetId(base, 'table', tableId);
      if (!table)
        throw new Error('Use a link with table= or pass source.tableId.');
      const page = (await api.searchBitableRecords(base, table, {
        viewId,
        pageSize,
        pageToken,
        maxPages,
        automaticFields: false,
        fieldNames: [field],
        mode: 'raw',
      })) as Page;
      if (page.has_more && (!page.page_token || page.page_token === pageToken))
        throw new Error('Missing or repeated cursor. Nothing downloaded.');
      const selected = (page.items ?? []).filter(
        (r) => !recordIds || recordIds.includes(r.record_id),
      );
      const batch: Attachment[] = [];
      const missing: string[] = [];
      for (const row of selected) {
        const cell = row.fields[field];
        if (cell == null || (Array.isArray(cell) && !cell.length)) {
          missing.push(row.record_id);
          continue;
        }
        if (!Array.isArray(cell) || !cell.every(isFile))
          throw new Error('Choose an attachment field (type 17).');
        for (const file of cell) {
          batch.push({
            recordId: row.record_id,
            field,
            fileName: file.name,
            fileToken: file.url || file.file_token,
            resourceType: 'media',
          });
        }
      }
      if (batch.length > 30)
        throw new Error(
          'More than 30 attachments. Reduce pageSize or select recordIds. Nothing downloaded.',
        );
      const result = batch.length
        ? await api.downloadAttachments(batch, onConflict !== 'fail')
        : { downloaded: 0, failed: 0, results: [] };
      return {
        ...result,
        retryIndices: undefined,
        missing,
        notInPage: recordIds?.filter(
          (id) => !selected.some((r) => r.record_id === id),
        ),
        has_more: page.has_more,
        page_token: page.has_more ? page.page_token : undefined,
      };
    },
  ),
  tableTool(
    'read_feishu_attachment',
    'Quick text preview only (20 MiB). Use resourceType=file for Wiki file obj_token. Continue with nextOffset. For scans, layout, exact spreadsheet data or editing, download the original and use host tools. Optional local OCR is a fallback.',
    {
      ...downloadInput,
      version: z
        .string()
        .optional()
        .describe('Source revision to isolate cached previews.'),
      fresh: z.boolean().default(false),
      ocr: z
        .boolean()
        .default(false)
        .describe('Opt-in local OCR for scans, requires server support.'),
      offset: z.number().int().nonnegative().default(0),
      limit: z.number().int().min(1).max(32000).default(8000),
    },
    true,
    (p, api) =>
      api.readAttachment(
        p.fileToken,
        p.extra,
        p.offset,
        p.limit,
        p.resourceType,
        { fresh: p.fresh, version: p.version, ocr: p.ocr },
      ),
  ),
  tableTool(
    'import_feishu_table_file',
    'Import a CSV/XLSX/XLS from the current file root as a NEW spreadsheet or Base. Uses native conversion. Returns an asynchronous ticket; query status until job_status=0. Do not repeat an import while it is running.',
    {
      localPath: z.string().min(1),
      type: kind,
      folderToken: z.string().default(''),
      title: z.string().min(1).optional(),
    },
    false,
    (p, a) => a.importTableFile(p.localPath, p.type, p.folderToken, p.title),
  ),
  tableTool(
    'export_feishu_table_file',
    'Start a native CSV/XLSX export. subId is the worksheet ID for CSV or the data table ID for Base. Query status, then download using the returned ticket and token.',
    {
      table: z.string().min(1),
      type: kind,
      format: z.enum(['csv', 'xlsx']),
      subId: z.string().min(1).optional(),
    },
    false,
    (p, a) => a.exportTableFile(p.table, p.type, p.format, p.subId),
  ),
  tableTool(
    'get_feishu_table_transfer_status',
    'Read an import/export job. job_status=0 means success, 1/2 waiting/running, others failure. Imports return the new token and URL. Exports require the source token.',
    {
      direction: z.enum(['import', 'export']),
      ticket: z.string().min(1),
      token: z.string().min(1).optional(),
    },
    true,
    (p, a) => a.getTableTransferStatus(p.direction, p.ticket, p.token),
  ),
  tableTool(
    'download_feishu_table_export',
    'Save a completed export for host tools and return localPath. fileName has no directories and must match the export extension. Preserve existing files unless overwrite=true is explicitly requested.',
    {
      ticket: z.string().min(1),
      token: z.string().min(1),
      fileName: z.string().min(1),
      overwrite: z.boolean().default(false),
    },
    false,
    (p, a) => a.downloadTableExport(p.ticket, p.token, p.fileName, p.overwrite),
  ),
];
