import { TextCache, mapLimited } from '../../core/cache.js';
import { parseLink } from '../../core/resources/reference.js';
import {
  link,
  mkdtemp,
  rm,
  mkdir,
  readFile,
  realpath,
  stat,
  rename as replaceFile,
  lstat,
} from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import type { Readable } from 'node:stream';
import { preview } from './preview.js';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import FormData from 'form-data';
import { FeishuBaseApiService } from '../../services/feishu/FeishuBaseApiService.js';
import { resolveTableToken, targetId } from '../../utils/tableReference.js';
import { formatErrorMessage } from '../../utils/error.js';
import type { ApiError } from '../../services/baseService.js';

interface DownloadReference {
  fileToken: string;
  resourceType?: 'file' | 'media';
  extra?: string;
}

export interface Attachment extends DownloadReference {
  recordId?: string;
  field?: string;
  fileName: string;
}

// Parse locally. All authenticated requests go to the configured API host.
function parseReference({ fileToken, resourceType, extra }: DownloadReference) {
  if (/^[\w-]+$/.test(fileToken))
    return { token: fileToken, type: resourceType, extra };
  const { token, type, url } = parseLink(fileToken);
  if (!['file', 'media', 'wiki'].includes(type))
    throw new Error('Use the online document reader or export tool.');
  return { token, type, extra: extra ?? url.searchParams.get('extra') };
}

function downloadCode(error: unknown): number | undefined {
  const e = error as ApiError;
  return e?.apiError?.code ?? e?.status;
}

function validateFileName(fileName: string) {
  if (
    !fileName.trim() ||
    /[\\/:\0]/.test(fileName) ||
    fileName === '.' ||
    fileName === '..'
  )
    throw new Error('fileName must be a filename without directories.');
}

export async function fileRoot(): Promise<string> {
  const root = path.resolve(process.env.FEISHU_FILE_ROOT || 'feishu-files');
  await mkdir(root, { recursive: true, mode: 0o700 });
  return realpath(root);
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
export class FeishuTransferService extends FeishuBaseApiService {
  private readonly previews = new TextCache();
  private async openDownload(ref: DownloadReference): Promise<Readable> {
    let { token, type, extra } = parseReference(ref);
    if (type === 'wiki') {
      const { node } = await this.get<{
        node: { obj_type: string; obj_token: string };
      }>('/wiki/v2/spaces/get_node', { token });
      if (node.obj_type !== 'file')
        throw new Error(
          `Wiki type ${node.obj_type} requires its online document reader or export tool.`,
        );
      if (!node.obj_token || !/^[\w-]+$/.test(node.obj_token))
        throw new Error('Missing or invalid Wiki file token.');
      token = node.obj_token;
      type = 'file';
    }
    if (ref.resourceType && type !== ref.resourceType)
      throw new Error('resourceType conflicts with the download URL.');
    if (type === 'file' && extra)
      throw new Error('extra is only supported for embedded media.');

    const download = (kind: 'files' | 'medias') =>
      this.request<Readable>(
        `/drive/v1/${kind}/${token}/download`,
        'GET',
        extra ? { extra } : undefined,
        true,
        {},
        'stream',
      );
    if (type === 'file') return download('files');
    if (type === 'media' || extra) return download('medias');

    // Old callers supplied only an opaque token. A bare HTTP 403/404 from
    // medias can mean a Drive file. Never retry a specific Feishu error.
    try {
      return await download('medias');
    } catch (error) {
      const code = downloadCode(error);
      if (code !== 403 && code !== 404) throw error;
      try {
        return await download('files');
      } catch (fileError) {
        // Preserve the original denial if the token isn't a Drive file.
        if (code === 403 && downloadCode(fileError) === 404) throw error;
        throw fileError;
      }
    }
  }

  async readAttachment(
    fileToken: string,
    extra: string | undefined,
    offset: number,
    limit: number,
    resourceType?: DownloadReference['resourceType'],
    options: { version?: string; fresh?: boolean; ocr?: boolean } = {},
  ) {
    const text = await this.previews.get(
      [fileToken, extra, resourceType, options.version, Boolean(options.ocr)],
      async () => {
        const stream = await this.openDownload({
          fileToken,
          extra,
          resourceType,
        });
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of stream) {
          size += chunk.length;
          if (size > 20 * 1024 * 1024)
            throw new Error('Preview limit: 20 MiB. Download instead.');
          chunks.push(chunk);
        }
        const data = await preview(
          Buffer.concat(chunks),
          options.ocr ? 'ocr' : 'text',
          0,
          2_000_000,
        );
        return JSON.parse(data.toString()).text as string;
      },
      options.fresh,
    );
    const chars = Array.from(text);
    const end = Math.min(chars.length, offset + limit);
    return {
      text: chars.slice(offset, end).join(''),
      total: chars.length,
      nextOffset: end < chars.length ? end : null,
    };
  }

  private async saveAttachment(
    root: string,
    file: Attachment,
    rename: boolean,
  ) {
    validateFileName(file.fileName);
    const { name, ext } = path.parse(file.fileName);
    const dir = await mkdtemp(path.join(root, '.download-'));
    try {
      const temp = path.join(dir, 'content');
      const stream = await this.openDownload(file);
      await pipeline(
        stream,
        createWriteStream(temp, { flags: 'wx', mode: 0o600 }),
      );
      const { size } = await stat(temp);
      if (!size) throw new Error('Empty attachment response.');
      // Publish only complete files, without replacing existing files or symlinks.
      for (let attempt = 0; ; attempt++) {
        const fileName = attempt
          ? name + ' (' + attempt + ')' + ext
          : file.fileName;
        const localPath = path.join(root, fileName);
        try {
          await link(temp, localPath);
          return {
            fileName,
            originalName: file.fileName,
            localPath,
            bytes: size,
            extension: ext.slice(1).toLowerCase(),
            recordId: file.recordId,
            field: file.field,
          };
        } catch (error) {
          if (
            !rename ||
            (error as NodeJS.ErrnoException).code !== 'EEXIST' ||
            attempt >= 100
          )
            throw error;
        }
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  async downloadAttachments(files: Attachment[], rename = false) {
    if (!files.length || files.length > 30)
      throw new Error('Select 1 to 30 attachments per batch.');
    const root = await fileRoot();
    // Resolve same-name collisions in input order. Independent names may download in parallel.
    const names = files.map((f) => f.fileName.toLowerCase());
    const limit = new Set(names).size === names.length ? 3 : 1;
    const results = await mapLimited(files, limit, async (file) => {
      try {
        return await this.saveAttachment(root, file, rename);
      } catch (error) {
        const message =
          (error as NodeJS.ErrnoException).code === 'EEXIST'
            ? 'File already exists. Choose a different fileName.'
            : formatErrorMessage(error);
        return {
          fileName: file.fileName,
          recordId: file.recordId,
          field: file.field,
          code: downloadCode(error),
          error: message,
        };
      }
    });
    const failures = results.filter((item) => 'error' in item);
    const downloaded = results.length - failures.length;
    if (!downloaded) {
      const codes = new Set(failures.map((result) => result.code));
      throw Object.assign(new Error(JSON.stringify(results)), {
        code: codes.size === 1 ? failures[0].code : undefined,
      });
    }
    const retryIndices = results.flatMap((result, index) =>
      'error' in result ? [index] : [],
    );
    return { downloaded, failed: failures.length, results, retryIndices };
  }

  async importTable(
    localPath: string,
    type: 'sheet' | 'bitable',
    folderToken: string,
    title?: string,
  ): Promise<unknown> {
    const source = await importPath(localPath);
    const extension = path.extname(source).slice(1).toLowerCase();
    if (!['csv', 'xlsx', 'xls'].includes(extension))
      throw new Error('Import supports .csv, .xlsx, or .xls.');
    const info = await stat(source);
    if (!info.isFile() || info.size > 20 * 1024 * 1024)
      throw new Error('Import requires a file no larger than 20 MB.');
    const buffer = await readFile(source);
    const upload = await this.post<{ file_token: string }>(
      '/drive/v1/medias/upload_all',
      () => {
        const form = new FormData();
        form.append('file', buffer, {
          filename: path.basename(source),
          knownLength: buffer.length,
        });
        form.append('file_name', path.basename(source));
        form.append('parent_type', 'ccm_import_open');
        form.append('parent_node', folderToken || '/');
        form.append('size', String(buffer.length));
        form.append(
          'extra',
          JSON.stringify({ obj_type: type, file_extension: extension }),
        );
        return form;
      },
    );
    const task = await this.post<{ ticket: string }>('/drive/v1/import_tasks', {
      file_extension: extension,
      file_token: upload.file_token,
      type,
      file_name: title || path.basename(source, path.extname(source)),
      point: { mount_type: 1, mount_key: folderToken },
    });
    return { ...task, type, next: 'get_feishu_table_transfer_status' };
  }
  async exportTable(
    table: string,
    type: 'sheet' | 'bitable',
    format: 'csv' | 'xlsx',
    subId?: string,
  ): Promise<unknown> {
    if (type === 'bitable' || format === 'csv')
      subId = targetId(table, type === 'bitable' ? 'table' : 'sheet', subId);
    if ((type === 'bitable' || format === 'csv') && !subId)
      throw new Error(
        'subId is required for a Base data table or CSV worksheet export.',
      );
    const token = await resolveTableToken(table, type, (token) =>
      this.get('/wiki/v2/spaces/get_node', { token }),
    );
    const task = await this.post<{ ticket: string }>('/drive/v1/export_tasks', {
      token,
      type,
      file_extension: format,
      sub_id: subId,
    });
    return {
      ...task,
      token,
      type,
      format,
      next: 'get_feishu_table_transfer_status',
    };
  }
  async transferStatus(
    direction: 'import' | 'export',
    ticket: string,
    token?: string,
  ): Promise<{
    result: {
      job_status?: number;
      job_error_msg?: string;
      file_token?: string;
      file_extension?: string;
    };
  }> {
    if (direction === 'export' && !token)
      throw new Error(
        'Export status requires the source token returned by export_feishu_table_file.',
      );
    return this.get(
      `/drive/v1/${direction}_tasks/${encodeURIComponent(ticket)}`,
      direction === 'export' ? { token } : undefined,
    );
  }
  async downloadExport(
    ticket: string,
    token: string,
    fileName: string,
    overwrite: boolean,
  ): Promise<unknown> {
    validateFileName(fileName);
    const result = (await this.transferStatus('export', ticket, token)).result;
    if (result.job_status !== 0 || !result.file_token)
      throw new Error(
        `Export is not ready: ${result.job_status}, ${result.job_error_msg || 'check transfer status'}`,
      );
    if (path.extname(fileName).toLowerCase() !== `.${result.file_extension}`)
      throw new Error(`fileName must end in .${result.file_extension}`);
    const destination = path.join(await fileRoot(), fileName);
    if (overwrite) {
      try {
        if ((await lstat(destination)).isSymbolicLink())
          throw new Error('Cannot overwrite a symlink.');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    const dir = await mkdtemp(path.join(path.dirname(destination), '.export-'));
    try {
      const temp = path.join(dir, 'file');
      const input = await this.request<Readable>(
        `/drive/v1/export_tasks/file/${encodeURIComponent(result.file_token)}/download`,
        'GET',
        undefined,
        true,
        {},
        'stream',
      );
      await pipeline(
        input,
        createWriteStream(temp, { flags: 'wx', mode: 0o600 }),
      );
      const { size } = await stat(temp);
      if (!size) throw new Error('Empty export.');
      if (overwrite) await replaceFile(temp, destination);
      else await link(temp, destination);
      return {
        localPath: destination,
        bytes: size,
        format: result.file_extension,
      };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
