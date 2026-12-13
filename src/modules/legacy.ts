import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { FeishuApiService } from '../services/feishuApiService.js';
import type { TableTool } from './tableTools.js';

export interface LegacyRegistrar {
  tool<S extends z.ZodRawShape>(
    name: string,
    description: string,
    shape: S,
    run: (input: z.output<z.ZodObject<S>>) => Promise<CallToolResult>,
  ): void;
}
type Installer = (sink: LegacyRegistrar, api: FeishuApiService) => void;

// Legacy document tools return MCP content blocks (including images).
// Preserve them on the wire while sharing their schemas with the CLI.
export function legacyTools(api: FeishuApiService, ...install: Installer[]) {
  const tools: TableTool[] = [];
  const sink: LegacyRegistrar = {
    tool(name, description, shape, run) {
      const schema = z.object(shape);
      tools.push({
        name,
        description,
        schema,
        legacy: true,
        readOnly: /^(get|list|search)_/.test(name),
        execute: (params) => run(schema.parse(params)),
      });
    },
  };
  for (const register of install) register(sink, api);
  return tools;
}
