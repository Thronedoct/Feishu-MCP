import { legacyTools } from '../legacy.js';
import { defineModule } from '../FeatureModule.js';
import { MODULE_SCOPES } from '../../services/constants/feishuScopes.js';
import { registerMemberTools } from './tools/memberTools.js';

export const memberModule = defineModule({
  id: 'member',
  name: '飞书成员',
  description:
    '通过用户名关键词搜索用户，返回头像、部门、open_id 等，用于任务指派（1 个工具）',
  requiredScopes: MODULE_SCOPES.member,
  tools: (api) => legacyTools(api, registerMemberTools),
});
