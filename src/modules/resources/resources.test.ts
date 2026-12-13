import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { FeishuApiService } from '../../services/feishuApiService.js';
import { ModuleRegistry } from '../ModuleRegistry.js';
import { Config } from '../../utils/config.js';
import { checkPolicy, permitted } from '../../core/auth/policy.js';
import { TextCache, mapLimited } from '../../core/cache.js';
import { resolveResource } from '../../core/resources/reference.js';
import { caller } from '../../core/auth/identity.js';
import { registerTableTools } from '../tableTools.js';
import { resourceTools } from './tools.js';

test('MCP reads original Wiki links, preserves ranges and returns verified access', async (t) => {
  const cfg = Config.getInstance();
  const previous = cfg.features.enabledModules;
  cfg.features.enabledModules = ['all'];
  t.after(() => {
    cfg.features.enabledModules = previous;
  });
  const server = new McpServer({ name: 'resource-fixture', version: '1' });
  const api = {
    resources: {
      children: async () => ({
        items: [
          { obj_token: 'download', title: 'example.doc', obj_type: 'file' },
          { obj_type: 'docx' },
        ],
        has_more: false,
      }),
      wiki: async (id: string) => ({
        obj_type: id === 'table' ? 'bitable' : 'sheet',
        obj_token: 'origin',
        space_id: 'space',
      }),
      access: async (id: string, type: string, action: string) =>
        id === 'origin' && type === 'sheet' && action === 'view',
      blocks: async () => ({
        items: [{ block_id: 'b', file: { name: 'example', token: 'object' } }],
        has_more: true,
        page_token: 'next',
      }),
    },
    listSheets: async () => ({ sheets: [{ title: 'Sheet', sheet_id: 'tab' }] }),
    readSheetCells: async (id: string, range: string) => {
      assert.equal(id, 'origin');
      assert.equal(range, 'tab!A1:B2');
      return {
        valueRange: {
          values: [
            ['id', 'value'],
            ['1', 0],
          ],
        },
      };
    },
    searchBitableRecords: async (
      id: string,
      table: string,
      p: { viewId: string },
    ) => {
      assert.deepEqual([id, table, p.viewId], ['origin', 'tbl1', 'vew1']);
      return {
        items: [
          {
            record_id: 'rec1',
            fields: { file: [{ file_token: 'x', name: 'x.pdf' }] },
          },
        ],
        total: 2,
        has_more: true,
        page_token: 'next',
      };
    },
    listBitableFields: async () => ({
      items: [{ field_name: 'file' }],
      has_more: false,
    }),
  } as unknown as FeishuApiService;
  registerTableTools(server, api, resourceTools);
  const client = new Client({ name: 'client', version: '1' });
  const [left, right] = InMemoryTransport.createLinkedPair();
  await server.connect(right);
  await client.connect(left);
  t.after(async () => {
    await client.close();
    await server.close();
  });
  const link = 'https://demo.feishu.cn/wiki/spreadsheet?sheet=tab&range=A1:B2';
  const base = 'https://demo.feishu.cn/wiki/table?table=tbl1&view=vew1';
  async function call(
    name: string,
    resource: string,
    params: Record<string, unknown> = {},
    fail = false,
  ) {
    const response = await client.callTool({
      name,
      arguments: { resource, ...params },
    });
    const result = JSON.parse((response.content as { text: string }[])[0].text);
    assert.equal(Boolean(response.isError), fail, result.message);
    return result;
  }
  assert.equal((await call('inspect_feishu_resource', link)).token, 'origin');
  assert.equal((await call('check_feishu_access', link)).allowed, true);
  assert.equal(
    (await call('check_feishu_access', link, { action: 'edit' })).allowed,
    false,
  );
  assert.deepEqual((await call('inspect_feishu_table', link)).sample, [
    ['1', 0],
  ]);
  assert.equal(
    (await call('read_feishu_resource', link, { mode: 'text' })).values,
    'id\tvalue\n1\t0',
  );
  assert.match(
    (await call('read_feishu_resource', link, { sheetId: 'other' }, true))
      .message,
    /Conflicting/,
  );
  assert.match(
    (await call('read_feishu_resource', link, { range: 'A2:B3' }, true))
      .message,
    /Conflicting/,
  );
  assert.equal((await call('inspect_feishu_table', base)).complete, false);
  const nested = await call('list_feishu_attachments', link, {
    wikiChildren: true,
  });
  assert.equal(nested.nodesScanned, 2);
  assert.deepEqual(nested.items, [
    { fileName: 'example.doc', fileToken: 'download', resourceType: 'file' },
  ]);
  const list = await call('list_feishu_attachments', base);
  assert.equal(list.nextCursor, 'next');
  assert.equal(list.items[0].fileToken, 'x');
  const doc = await call(
    'list_feishu_attachments',
    'https://demo.feishu.cn/docx/foo',
  );
  assert.equal(doc.items[0].fileToken, 'object');
  await call(
    'list_feishu_attachments',
    'https://demo.feishu.cn/docx/foo',
    { pageToken: 'next' },
    true,
  );
});
test('resource references reject spoofed hosts, missing type and wrong node types', async () => {
  const wiki = async () => ({ obj_type: 'sheet', obj_token: 'sample' });
  await assert.rejects(
    resolveResource('https://feishu.cn.invalid/wiki/x', undefined, wiki),
  );
  await assert.rejects(resolveResource('bare', undefined, wiki));
  await assert.rejects(
    resolveResource('https://a.feishu.cn/wiki/x', 'file', wiki),
  );
});
test('policy requires explicit targets and consumes destructive confirmations once', (t) => {
  const previous = { ...process.env };
  t.after(() => {
    process.env = previous;
  });
  process.env.FEISHU_ACCESS_MODE = 'readonly';
  assert.ok(!permitted('delete_feishu_bitable_records', false));
  assert.ok(!permitted('get_feishu_authorization_url', true));
  process.env.FEISHU_ACCESS_MODE = 'readwrite';
  assert.throws(() =>
    checkPolicy('edit', false, { operation: { action: 'delete' } }),
  );
  process.env.FEISHU_ACCESS_MODE = 'full';
  process.env.FEISHU_ALLOWED_RESOURCES = 'allowed';
  assert.throws(() => checkPolicy('read', true, { resource: 'other' }));
  assert.throws(() => checkPolicy('search', true, { query: 'test' }));
  assert.throws(() =>
    checkPolicy('download', false, {
      files: [{ fileToken: 'allowed' }, { fileToken: 'other' }],
    }),
  );
  process.env.FEISHU_CONFIRM_DESTRUCTIVE = 'true';
  const request = { base: 'allowed', recordIds: ['a'] };
  const id = checkPolicy('delete_items', false, request)!.confirmation;
  assert.throws(() =>
    checkPolicy('delete_items', false, { ...request, recordIds: ['b'] }, id),
  );
  assert.equal(checkPolicy('delete_items', false, request, id), undefined);
  assert.throws(() => checkPolicy('delete_items', false, request, id));
});
test('preview snapshots coalesce reads but isolate revisions, principals and failures', async (t) => {
  const cache = new TextCache();
  const cfg = Config.getInstance().feishu;
  const before = { ...cfg };
  t.after(() => Object.assign(cfg, before));
  cfg.authType = 'tenant';
  cfg.appId = 'one';
  const first = caller().identity;
  let fetches = 0;
  const read = async () => String(++fetches);
  assert.deepEqual(
    await Promise.all([cache.get(['f', 1], read), cache.get(['f', 1], read)]),
    ['1', '1'],
  );
  assert.equal(await cache.get(['f', 2], read), '2');
  assert.equal(await cache.get(['f', 2], read, true), '3');
  cfg.appId = 'two';
  assert.notEqual(caller().identity, first);
  assert.equal(await cache.get(['f', 2], read), '4');
  await assert.rejects(
    cache.get(['fail'], async () => {
      throw new Error('offline');
    }),
  );
  assert.equal(await cache.get(['fail'], read), '5');
});
test('bounded workers return input order', async () => {
  let active = 0,
    peak = 0;
  const items = [4, 1, 3, 2, 0];
  const out = await mapLimited(items, 2, async (n) => {
    peak = Math.max(peak, ++active);
    await new Promise((r) => setTimeout(r, n));
    active--;
    return n;
  });
  assert.deepEqual(out, items);
  assert.equal(peak, 2);
});
test('every module has an unambiguous tool definition', () => {
  const tools = ModuleRegistry.getAllModules().flatMap((m) =>
    m.tools({} as FeishuApiService),
  );
  assert.equal(new Set(tools.map((t) => t.name)).size, tools.length);
  for (const tool of tools)
    assert.ok(tool.name && tool.description && tool.schema);
});
