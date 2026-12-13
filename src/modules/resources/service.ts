import { FeishuBaseApiService } from '../../services/feishu/FeishuBaseApiService.js';
import type { WikiNode } from '../../core/resources/reference.js';

export class ResourceService extends FeishuBaseApiService {
  async wiki(token: string) {
    const { node } = await this.get<{ node: WikiNode }>(
      '/wiki/v2/spaces/get_node',
      { token },
    );
    return node;
  }
  children(space: string, parent: string, size: number, cursor?: string) {
    return this.get<{
      items: WikiNode[];
      has_more: boolean;
      page_token?: string;
    }>(`/wiki/v2/spaces/${encodeURIComponent(space)}/nodes`, {
      parent_node_token: parent,
      page_size: size,
      page_token: cursor,
    });
  }
  async access(token: string, type: string, action: string) {
    const result = await this.get<{ auth_result: boolean }>(
      `/drive/v1/permissions/${token}/members/auth`,
      { type, action },
    );
    if (typeof result?.auth_result !== 'boolean')
      throw new Error('Permission check returned no decision.');
    return result.auth_result;
  }
  async maskedAccount() {
    const info = await this.get<{ open_id?: string; name?: string }>(
      '/authen/v1/user_info',
    );
    return {
      name: info?.name?.slice(0, 1) ? info.name.slice(0, 1) + '***' : undefined,
      suffix: info?.open_id?.slice(-4),
    };
  }
  blocks(token: string, size: number, cursor?: string) {
    return this.get<{ items: Block[]; has_more: boolean; page_token?: string }>(
      `/docx/v1/documents/${token}/blocks`,
      { page_size: size, page_token: cursor, document_revision_id: -1 },
    );
  }
}
export interface Block {
  block_id: string;
  file?: { token: string; name?: string };
  image?: { token: string };
}
