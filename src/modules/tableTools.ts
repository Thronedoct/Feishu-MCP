import { checkPolicy, permitted } from '../core/auth/policy.js';
import { caller } from '../core/auth/identity.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { FeishuApiService } from '../services/feishuApiService.js';
import { formatErrorMessage } from '../utils/error.js';
import { Logger } from '../utils/logger.js';
import { resolveTargets } from './targets.js';
import { randomUUID } from 'node:crypto';
import { transferSchema, withTransfer } from './transfer/workspace.js';

export function logTool(
  name: string,
  status: 'ok' | 'partial' | 'failed',
  metrics: Record<string, number | boolean | string | undefined>,
): void {
  const label = '[FeishuMCP] ' + name + ' ' + status;
  if (process.env.FEISHU_TOOL_LOG === '1') {
    process.stderr.write(label + ' ' + JSON.stringify(metrics) + '\n');
  } else if (status === 'ok') Logger.info(label, metrics);
  else Logger.warn(label, metrics);
}

function diagnostic(error: unknown, toolName: string) {
  const e = error as {
    apiError?: { code: number };
    status?: number;
    code?: number;
    logId?: string;
  };
  const code = e?.apiError?.code ?? e?.code ?? e?.status;
  const download =
    toolName === 'download_feishu_attachments' ||
    toolName === 'read_feishu_attachment';
  const guides: Record<string, string> = {
    91402:
      'Reopen the original Base or Wiki URL. Verify access. Never guess tokens.',
    1254004:
      'Use the table from the original link or list tables in this Base.',
    1254041: 'List tables in the selected Base and check the table ID.',
    1254042: 'List views for the selected table.',
    99991663: 'Refresh user authorization.',
    99991672: 'Check app scopes and user grants.',
    403: download
      ? 'Check file download rights. Use file for Wiki obj_type=file, media for embedded attachments and the full URL for protected Base fields.'
      : 'Check sharing permissions and app scopes.',
    401: 'Refresh authorization.',
    99991400: 'Rate limited. Wait before reading again.',
    429: 'Rate limited. Wait before reading again.',
  };
  return {
    code,
    suggestion: guides[String(code)],
    logId: e?.logId,
    retryable: [429, 99991400, 502, 503, 504].includes(Number(code)),
  };
}

export function tableTool<S extends z.ZodRawShape>(
  name: string,
  description: string,
  shape: S,
  readOnly: boolean,
  handler: (
    params: z.output<z.ZodObject<S>>,
    api: FeishuApiService,
  ) => Promise<unknown>,
) {
  const schema = z.object(shape);
  return {
    name,
    description,
    schema,
    readOnly,
    execute: (params: unknown, api: FeishuApiService) => {
      const input = schema.parse(params);
      resolveTargets(input);
      return handler(input, api);
    },
  };
}

export interface TableTool {
  name: string;
  legacy?: boolean;
  description: string;
  schema: z.AnyZodObject;
  readOnly: boolean;
  execute(params: unknown, api: FeishuApiService): Promise<unknown>;
}

export function inputSchema(tool: TableTool) {
  const schema = transferSchema(tool.name, tool.schema);
  return !tool.readOnly && process.env.FEISHU_CONFIRM_DESTRUCTIVE === 'true'
    ? schema.extend({
        confirmation: z
          .string()
          .uuid()
          .optional()
          .describe('Single-use confirmation returned by the preview.'),
      })
    : schema;
}

export async function invokeTool(
  tool: TableTool,
  api: FeishuApiService,
  params: unknown,
) {
  const { confirmation, workspaceTransfer, ...input } =
    inputSchema(tool).parse(params);
  const preview = checkPolicy(tool.name, tool.readOnly, input, confirmation);
  return (
    preview ?? withTransfer(workspaceTransfer, () => tool.execute(input, api))
  );
}

/** Share validation and error reporting between MCP and CLI entry points. */
export function registerTableTools(
  server: McpServer,
  api: FeishuApiService,
  tools: TableTool[],
): void {
  for (const tool of tools) {
    if (!permitted(tool.name, tool.readOnly)) continue;
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: inputSchema(tool).shape,
        annotations: { readOnlyHint: tool.readOnly },
      },
      async (params: unknown): Promise<CallToolResult> => {
        const id = randomUUID().slice(0, 8);
        const start = Date.now();
        try {
          const result = await invokeTool(tool, api, params);
          if (
            tool.legacy &&
            result &&
            typeof result === 'object' &&
            'content' in result
          ) {
            const response = result as CallToolResult;
            logTool(tool.name, response.isError ? 'failed' : 'ok', {
              id,
              ms: Date.now() - start,
              auth: caller().authType,
            });
            return response;
          }
          const text = JSON.stringify(result) ?? 'null';
          const stats = result as
            | {
                downloaded?: number;
                total?: number;
                complete?: boolean;
                failed?: number;
                pages?: number;
                returnedRecords?: number;
                has_more?: boolean;
              }
            | undefined;
          const metrics = {
            id,
            auth: caller().authType,
            ms: Date.now() - start,
            bytes: Buffer.byteLength(text),
            pages: stats?.pages,
            rows: stats?.returnedRecords,
            complete: stats?.complete,
            total: stats?.total,
            hasMore: stats?.has_more,
            downloaded: stats?.downloaded,
            failed: stats?.failed,
            requested:
              stats?.downloaded !== undefined
                ? stats.downloaded + (stats.failed ?? 0)
                : undefined,
            resource: tool.name.includes('attachment')
              ? 'attachment'
              : undefined,
          };
          logTool(tool.name, stats?.failed ? 'partial' : 'ok', metrics);
          return { content: [{ type: 'text', text }] };
        } catch (error) {
          const info = diagnostic(error, tool.name);
          logTool(tool.name, 'failed', {
            id,
            auth: caller().authType,
            ms: Date.now() - start,
            code: Number(info.code) || 'validation',
            logId: info.logId,
            retryable: tool.readOnly && info.retryable,
          });
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  id,
                  ...info,
                  retryable: tool.readOnly && info.retryable,
                  message: formatErrorMessage(error),
                }),
              },
            ],
          };
        }
      },
    );
  }
}
