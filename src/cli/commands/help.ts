import { toJsonSchemaCompat } from '@modelcontextprotocol/sdk/server/zod-json-schema-compat.js';
import { catalog, listTools } from '../dispatcher.js';
import { inputSchema } from '../../modules/tableTools.js';

export function handleHelp(args: string[]) {
  const auth = process.env.FEISHU_AUTH_TYPE === 'user' ? 'user' : 'tenant';
  const name = args[0];
  const tool = catalog(auth).find((t) => t.name === name);
  const output = tool
    ? {
        name,
        description: tool.description,
        arguments: toJsonSchemaCompat(inputSchema(tool)),
      }
    : {
        tools: listTools(auth),
        error: name ? 'Unknown or disabled tool: ' + name : undefined,
      };
  if (name && !tool) process.exitCode = 1;
  process.stdout.write(JSON.stringify(output, null, 2) + '\n');
}
