import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import '../../services/feishuApiService.js';
import type { AuthService } from '../../services/feishuAuthService.js';
import type { FeishuApiService } from '../../services/feishuApiService.js';
import { FeishuTransferService } from './FeishuTransferService.js';
import { transferTools } from './tools.js';

async function withRoot(run: (root: string) => Promise<void>) {
  const previous = process.env.FEISHU_FILE_ROOT;
  const root = await mkdtemp(path.join(os.tmpdir(), 'feishu-attachments-'));
  process.env.FEISHU_FILE_ROOT = root;
  try {
    await run(root);
  } finally {
    if (previous === undefined) delete process.env.FEISHU_FILE_ROOT;
    else process.env.FEISHU_FILE_ROOT = previous;
    await rm(root, { recursive: true, force: true });
  }
}

test('downloads binary attachments and preserves Base permissions and API errors', async () => {
  const extra = JSON.stringify({
    bitablePerm: { tableId: 'tblExample', rev: 32 },
  });
  const payload = Buffer.from([0x50, 0x4b, 3, 4, 255, 0]);
  const calls: URL[] = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url!, 'http://localhost');
    calls.push(url);
    if (url.pathname.includes('denied')) {
      res.writeHead(url.pathname.includes('denied200') ? 200 : 403, {
        'content-type': 'application/json',
      });
      res.end(JSON.stringify({ code: 1061004, msg: 'permission denied' }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    res.end(payload);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  const service = new FeishuTransferService({} as AuthService);
  Object.assign(service, {
    getBaseUrl: () => `http://127.0.0.1:${port}`,
    getAccessToken: async () => 'test',
  });
  try {
    await withRoot(async (root) => {
      const batch = await service.downloadAttachments([
        { fileToken: 'doc_token', fileName: '文档.docx' },
        { fileToken: 'denied', fileName: 'denied.pdf' },
        { fileToken: 'denied200', fileName: 'error.pdf' },
        {
          fileToken:
            'https://open.feishu.cn/open-apis/drive/v1/medias/base-token/download?extra=' +
            encodeURIComponent(extra),
          fileName: 'slides.pptx',
        },
      ]);
      assert.equal(batch.downloaded, 2);
      assert.equal(batch.failed, 2);
      assert.ok(
        calls.some((u) => u.pathname === '/drive/v1/medias/doc_token/download'),
      );
      assert.equal(
        calls
          .find((u) => u.pathname === '/drive/v1/medias/base-token/download')
          ?.searchParams.get('extra'),
        extra,
      );
      const [doc, denied, denied200] = batch.results;
      assert.ok('bytes' in doc && 'error' in denied && 'error' in denied200);
      assert.equal(doc.bytes, payload.length);
      assert.match(denied.error, /1061004/);
      assert.match(denied200.error, /permission denied/);
      assert.deepEqual(await readFile(path.join(root, '文档.docx')), payload);
      assert.deepEqual((await readdir(root)).sort(), [
        'slides.pptx',
        '文档.docx',
      ]);
    });
  } finally {
    server.close();
  }
});

test('rejects unsafe paths and URLs, preserves existing files and removes partial downloads', async () => {
  const service = new FeishuTransferService({} as AuthService);
  let calls = 0;
  Object.assign(service, {
    request: async (endpoint: string) => {
      calls++;
      return Readable.from(
        (async function* () {
          yield Buffer.from('sample');
          if (endpoint.includes('/partial/'))
            throw new Error('connection dropped');
        })(),
      );
    },
  });
  await withRoot(async (root) => {
    const original = path.join(root, 'keep.pdf');
    await writeFile(original, 'old');
    await assert.rejects(
      service.downloadAttachments([
        { fileToken: 'file', fileName: '../outside' },
        { fileToken: 'file', fileName: '..\\outside' },
        {
          fileToken:
            'https://example.org/open-apis/drive/v1/medias/file/download',
          fileName: 'external',
        },
        { fileToken: 'file', fileName: 'keep.pdf' },
        { fileToken: 'partial', fileName: 'partial' },
      ]),
      /already exists.*connection dropped/,
    );
    assert.equal(calls, 2);
    assert.equal(await readFile(original, 'utf8'), 'old');
    assert.deepEqual(await readdir(root), ['keep.pdf']);
  });
});

test('automatic names do not overwrite and keep record provenance', async () => {
  const service = new FeishuTransferService({} as AuthService);
  Object.assign(service, { request: async () => Readable.from(['ok']) });
  await withRoot(async (root) => {
    const result = await service.downloadAttachments(
      ['A', 'B'].map((recordId) => ({
        fileToken: 'token',
        fileName: 'sample.docx',
        recordId,
      })),
      true,
    );
    assert.equal(result.downloaded, 2);
    assert.equal(result.results[1].recordId, 'B');
    assert.equal(result.results[1].fileName, 'sample (1).docx');
    assert.equal((await readdir(root)).length, 2);
  });
});

test('download tool requires a bounded nonempty batch and declares local writes', () => {
  const tool = transferTools.find(
    (t) => t.name === 'download_feishu_attachments',
  )!;
  assert.equal(tool.readOnly, false);
  const file = { fileToken: 'file', fileName: 'file.docx' };
  assert.ok(tool.schema.safeParse({ files: [file] }).success);
  assert.ok(!tool.schema.safeParse({ files: [] }).success);
  assert.ok(!tool.schema.safeParse({ files: Array(31).fill(file) }).success);
});

test('Wiki nodes and Drive files use the file API for both tools, even in mixed batches', async () => {
  const service = new FeishuTransferService({} as AuthService);
  const api = service as unknown as FeishuApiService;
  const calls: string[] = [];
  Object.assign(service, {
    request: async (endpoint: string, method: string, params: unknown) => {
      calls.push(endpoint);
      assert.equal(method, 'GET');
      if (endpoint === '/wiki/v2/spaces/get_node') {
        assert.deepEqual(params, { token: 'node' });
        return { node: { obj_type: 'file', obj_token: 'original' } };
      }
      assert.equal(params, undefined);
      return Readable.from([Buffer.from('sample')]);
    },
  });
  const wiki = 'https://example.feishu.cn/wiki/node?from=share';
  const download = transferTools.find(
    (t) => t.name === 'download_feishu_attachments',
  )!;
  const read = transferTools.find((t) => t.name === 'read_feishu_attachment')!;
  await withRoot(async (root) => {
    const files = [
      { fileToken: 'opaque', resourceType: 'file', fileName: 'one.doc' },
      { fileToken: wiki, fileName: 'two.docx' },
      {
        fileToken: 'https://example.larksuite.com/file/drive',
        fileName: 'three.pdf',
      },
      { fileToken: 'embedded', resourceType: 'media', fileName: 'four.txt' },
      {
        fileToken:
          'https://open.feishu.cn/open-apis/drive/v1/files/asset/download',
        fileName: 'five.txt',
      },
    ];
    const result = (await download.execute({ files }, api)) as {
      downloaded: number;
      results: { fileName: string }[];
    };
    assert.equal(result.downloaded, files.length);
    assert.deepEqual(
      result.results.map((r) => r.fileName),
      files.map((f) => f.fileName),
    );
    assert.equal(await readFile(path.join(root, 'one.doc'), 'utf8'), 'sample');
    for (const item of [files[0], files[1]]) {
      assert.deepEqual(await read.execute({ ...item, limit: 3 }, api), {
        text: 'sam',
        nextOffset: 3,
        total: 6,
      });
    }
  });
  assert.deepEqual(
    [...calls].sort(),
    [
      '/drive/v1/files/opaque/download',
      '/wiki/v2/spaces/get_node',
      '/drive/v1/files/original/download',
      '/drive/v1/files/drive/download',
      '/drive/v1/medias/embedded/download',
      '/drive/v1/files/asset/download',
      '/drive/v1/files/opaque/download',
      '/wiki/v2/spaces/get_node',
      '/drive/v1/files/original/download',
    ].sort(),
  );
});

test('old bare tokens recover from plain HTTP 403 and 404, preserving real failures', async () => {
  const calls: string[] = [];
  const server = http.createServer((req, res) => {
    calls.push(req.url!);
    if (req.url!.includes('/medias/')) {
      res.writeHead(req.url!.includes('missing') ? 404 : 403);
      res.end('Forbidden');
    } else res.end('file bytes');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  const service = new FeishuTransferService({} as AuthService);
  Object.assign(service, {
    getBaseUrl: () => `http://127.0.0.1:${port}`,
    getAccessToken: async () => 'test',
  });
  try {
    await withRoot(async (root) => {
      const result = await service.downloadAttachments([
        { fileToken: 'wiki_file', fileName: 'legacy.doc' },
      ]);
      assert.equal(result.downloaded, 1);
      assert.equal(
        await readFile(path.join(root, 'legacy.doc'), 'utf8'),
        'file bytes',
      );
      assert.equal(
        (await service.readAttachment('missing', undefined, 0, 10)).text,
        'file bytes',
      );
      await assert.rejects(
        service.downloadAttachments([
          { fileToken: 'denied', resourceType: 'media', fileName: 'no.docx' },
          { fileToken: 'protected', extra: '{}', fileName: 'base.docx' },
        ]),
        { code: 403 },
      );
      assert.deepEqual(await readdir(root), ['legacy.doc']);
      assert.deepEqual(
        [...calls].sort(),
        [
          '/drive/v1/medias/wiki_file/download',
          '/drive/v1/files/wiki_file/download',
          '/drive/v1/medias/missing/download',
          '/drive/v1/files/missing/download',
          '/drive/v1/medias/denied/download',
          '/drive/v1/medias/protected/download?extra=%7B%7D',
        ].sort(),
      );
    });
  } finally {
    server.close();
  }
});

test('never switches APIs for typed requests, specific API errors or unrelated failures', async () => {
  const svc = new FeishuTransferService({} as AuthService);
  const calls: string[] = [];
  let error: unknown;
  Object.assign(svc, {
    request: async (path: string) => {
      calls.push(path);
      throw error;
    },
  });
  for (const code of [401, 429, 503, 99991672, 1061004]) {
    error = { status: code > 999 ? 403 : code, apiError: { code } };
    await assert.rejects(
      svc.readAttachment('test', undefined, 0, 1),
      (e) => e === error,
    );
  }
  assert.deepEqual(calls, Array(5).fill('/drive/v1/medias/test/download'));
  error = { status: 403 };
  await assert.rejects(
    svc.readAttachment('test', undefined, 0, 1, 'file'),
    (e) => e === error,
  );
  assert.deepEqual(calls.slice(5), ['/drive/v1/files/test/download']);
});

test('rejects online docs, conflicting hints, invalid Wiki results and untrusted hosts', async () => {
  const svc = new FeishuTransferService({} as AuthService);
  const wiki = 'https://example.feishu.cn/wiki/node';
  const calls: string[] = [];
  let node = { obj_type: 'docx', obj_token: 'online' };
  Object.assign(svc, {
    request: async (path: string) => {
      calls.push(path);
      return { node };
    },
  });
  await assert.rejects(
    svc.readAttachment(wiki, undefined, 0, 1),
    /online document/,
  );
  node = { obj_type: 'file', obj_token: '../invalid' };
  await assert.rejects(svc.readAttachment(wiki, undefined, 0, 1), /invalid/);
  await assert.rejects(
    svc.readAttachment('https://feishu.cn.invalid/file/x', undefined, 0, 1),
  );
  await assert.rejects(
    svc.readAttachment(
      'https://example.feishu.cn/file/x',
      undefined,
      0,
      1,
      'media',
    ),
    /conflicts/,
  );
  await assert.rejects(
    svc.readAttachment('opaque', '{}', 0, 1, 'file'),
    /extra/,
  );
  assert.deepEqual(calls, Array(2).fill('/wiki/v2/spaces/get_node'));
});
