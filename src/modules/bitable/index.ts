import { defineModule } from '../FeatureModule.js';
import { MODULE_SCOPES } from '../../services/constants/feishuScopes.js';
import { bitableTools } from './tools.js';

export const bitableModule = defineModule({
  id: 'bitable',
  name: '飞书多维表格',
  description: '多维表格创建、字段查询、记录筛选及批量读写',
  requiredScopes: MODULE_SCOPES.bitable,
  tools: () => bitableTools,
});
