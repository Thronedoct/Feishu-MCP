import { defineModule } from '../FeatureModule.js';
import { MODULE_SCOPES } from '../../services/constants/feishuScopes.js';
import { calendarTools } from './tools/calendarTools.js';

export const calendarModule = defineModule({
  id: 'calendar',
  name: '飞书日历',
  description: '飞书日历和日程管理',
  requiredScopes: MODULE_SCOPES.calendar,
  tools: () => calendarTools,
});
