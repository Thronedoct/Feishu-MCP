import { defineModule } from '../FeatureModule.js';
import { MODULE_SCOPES } from '../../services/constants/feishuScopes.js';
import { authTools } from './tools.js';
export const authModule = defineModule({
  id: 'auth',
  name: '授权状态',
  description: '检查授权与重新授权链接',
  requiredScopes: MODULE_SCOPES.auth,
  tools: () => authTools,
});
