import { defineModule } from '../FeatureModule.js';
import { MODULE_SCOPES } from '../../services/constants/feishuScopes.js';
import { resourceTools } from './tools.js';
export const resourcesModule = defineModule({
  id: 'resources',
  name: '飞书资源',
  description: '链接解析、权限查询与按需阅读',
  requiredScopes: MODULE_SCOPES.resources,
  tools: () => resourceTools,
});
