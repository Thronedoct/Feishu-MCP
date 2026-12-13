import { defineModule } from '../FeatureModule.js';
import { MODULE_SCOPES } from '../../services/constants/feishuScopes.js';
import { transferTools } from './tools.js';
export const transferModule = defineModule({
  id: 'transfer',
  name: '文件传输',
  description: '文档及多维表格附件下载、CSV/Excel 与飞书表格互转',
  requiredScopes: MODULE_SCOPES.transfer,
  tools: () => transferTools,
});
