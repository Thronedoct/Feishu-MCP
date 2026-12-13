import { ModuleRegistry } from '../modules/ModuleRegistry.js';
import { invokeTool } from '../modules/tableTools.js';
import { permitted } from '../core/auth/policy.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { importMarkdownToFeishuDocument } from '../modules/document/toolApi/index.js';
import { FeishuApiService } from '../services/feishuApiService.js';
import {
  UserContextManager,
  TokenCacheManager,
  AuthUtils,
  assertExplicitUserKey,
  isConfiguredUserKeyProvided,
} from '../utils/auth/index.js';
import { Config } from '../utils/config.js';
import { handleAuthRequired } from './commands/auth.js';

type AuthType = 'tenant' | 'user';
export function catalog(authType: AuthType = 'user') {
  const api = FeishuApiService.getInstance();
  const ids = process.env.FEISHU_ENABLED_MODULES
    ? Config.getInstance().features.enabledModules
    : ['all'];
  return ModuleRegistry.getEnabledModules(ids, authType)
    .flatMap((module) => module.tools(api))
    .filter((t) => permitted(t.name, t.readOnly));
}
export function listTools(authType?: AuthType) {
  return catalog(authType).map((t) => t.name);
}

function unwrap(name: string, response: CallToolResult) {
  const block = response.content[0];
  if (!block) return null;
  if (block.type === 'image')
    return name === 'get_feishu_whiteboard_content'
      ? { type: 'thumbnail', base64: block.data }
      : { base64: block.data };
  if (block.type !== 'text') return block;
  if (response.isError) throw new Error(block.text);
  try {
    return JSON.parse(block.text);
  } catch {
    return block.text;
  }
}

export async function dispatch(
  toolName: string,
  params: unknown,
): Promise<unknown> {
  const config = Config.getInstance();
  const tool = catalog(config.feishu.authType).find((t) => t.name === toolName);
  if (!tool)
    throw new Error(
      listTools('user').includes(toolName)
        ? `${toolName} requires FEISHU_AUTH_TYPE=user.`
        : 'Unknown or disabled tool: ' + toolName,
    );
  const userKey = config.feishu.userKey;
  const userContextManager = UserContextManager.getInstance();
  const apiService = FeishuApiService.getInstance();
  const baseUrl = `http://localhost:${config.server.port}`;

  // stdio 模式下，userKey 来自配置（环境变量或 CLI 参数），视为明确提供
  const isUserKeyProvided = isConfiguredUserKeyProvided(userKey);

  const invoke = (): Promise<unknown> =>
    userContextManager.run(
      { userKey, baseUrl, isUserKeyProvided, userKeyMode: 'stdio' },
      async () => {
        // The CLI alone can import a local Markdown file.
        if (
          toolName === 'import_markdown_to_feishu_document' &&
          params &&
          typeof params === 'object' &&
          'localPath' in params
        ) {
          const { checkPolicy } = await import('../core/auth/policy.js');
          checkPolicy(toolName, false, params as Record<string, unknown>);
          return importMarkdownToFeishuDocument(
            params as Parameters<typeof importMarkdownToFeishuDocument>[0],
            apiService,
            { runtimeMode: 'cli' },
          );
        }
        const result = await invokeTool(tool, apiService, params);
        return tool.legacy &&
          result &&
          typeof result === 'object' &&
          'content' in result
          ? unwrap(toolName, result as CallToolResult)
          : result;
      },
    );

  // 在 user 模式下，预先检查 token 是否有效，无效则触发授权流程
  if (
    config.feishu.authType === 'user' &&
    !['get_feishu_auth_status', 'get_feishu_authorization_url'].includes(
      toolName,
    )
  ) {
    assertExplicitUserKey(
      config.feishu.authType,
      config.feishu.requireUserKey,
      isUserKeyProvided,
      'stdio',
    );
    const clientKey = AuthUtils.generateClientKey(userKey);
    const status =
      TokenCacheManager.getInstance().checkUserTokenStatus(clientKey);
    if (!status.isValid && !status.canRefresh) {
      await handleAuthRequired(userKey);
    }
  }

  return await invoke();
}
