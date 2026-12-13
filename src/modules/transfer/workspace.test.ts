import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtemp,
  mkdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { FeishuApiService } from '../../services/feishuApiService.js';
import { fileRoot, importPath, withTransfer } from './workspace.js';
import { inputSchema, registerTableTools } from '../tableTools.js';
import { transferTools } from './tools.js';

const a = 'astrbot-' + 'a'.repeat(32);
const b = 'astrbot-' + 'b'.repeat(32);

test('only a pre-created private transfer can act as the MCP file root', async (t) => {
  const root = await realpath(
    await mkdtemp(path.join(os.tmpdir(), 'mcp-handoff-')),
  );
  const previous = { ...process.env };
  process.env.FEISHU_FILE_ROOT = root;
  process.env.FEISHU_WORKSPACE_BRIDGE = 'true';
  t.after(async () => {
    for (const key of ['FEISHU_WORKSPACE_BRIDGE', 'FEISHU_FILE_ROOT']) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    await rm(root, { recursive: true, force: true });
  });

  await assert.rejects(fileRoot(), /workspace plugin/);
  await assert.rejects(withTransfer(a, fileRoot), /ENOENT/);
  await mkdir(path.join(root, a));
  await mkdir(path.join(root, b));
  await writeFile(path.join(root, b, 'other.csv'), 'private');
  await assert.rejects(
    withTransfer(a, () => importPath(path.join(root, b, 'other.csv'))),
    /inside FEISHU_FILE_ROOT/,
  );
  const link = 'astrbot-' + 'c'.repeat(32);
  await symlink(path.join(root, b), path.join(root, link), 'junction');
  await assert.rejects(withTransfer(link, fileRoot), /Invalid AstrBot/);

  const server = new McpServer({ name: 'workspace-test', version: '1' });
  const api = {
    downloadAttachments: async () => {
      const dir = await fileRoot();
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(await fileRoot(), dir);
      return { dir };
    },
  } as unknown as FeishuApiService;
  registerTableTools(server, api, transferTools);
  const client = new Client({ name: 'workspace-client', version: '1' });
  const [left, right] = InMemoryTransport.createLinkedPair();
  await server.connect(right);
  await client.connect(left);
  t.after(async () => {
    await client.close();
    await server.close();
  });

  const name = 'download_feishu_attachments';
  const { tools } = await client.listTools();
  assert.deepEqual(
    tools
      .filter((tool) =>
        tool.inputSchema.required?.includes('workspaceTransfer'),
      )
      .map((tool) => tool.name)
      .sort(),
    [name, 'download_feishu_table_export', 'import_feishu_table_file'],
  );
  const call = (workspaceTransfer?: string) =>
    client.callTool({
      name,
      arguments: {
        workspaceTransfer,
        files: [{ fileToken: 'example', fileName: 'report.pdf' }],
      },
    });
  for (const invalid of [undefined, '../' + a, root, a + '/nested'])
    assert.equal((await call(invalid)).isError, true);
  const results = await Promise.all([call(a), call(b)]);
  for (const [index, result] of results.entries()) {
    assert.notEqual(result.isError, true);
    const [block] = result.content as { text: string }[];
    assert.equal(JSON.parse(block.text).dir, path.join(root, [a, b][index]));
  }
  await assert.rejects(fileRoot(), /workspace plugin/);
  delete process.env.FEISHU_WORKSPACE_BRIDGE;
  assert.equal(await fileRoot(), root);
  assert.ok(
    transferTools.every((tool) => !inputSchema(tool).shape.workspaceTransfer),
  );
});
