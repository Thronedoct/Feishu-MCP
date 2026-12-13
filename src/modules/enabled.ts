import { MODULE_SCOPES } from '../services/constants/feishuScopes.js';
const userOnly = new Set(['task', 'calendar', 'member']);

export function enabledModules(ids: string[], authType: 'user' | 'tenant') {
  const requested = new Set(
    ids.includes('all') ? Object.keys(MODULE_SCOPES) : ids,
  );
  if (requested.has('task')) requested.add('member');
  return [...requested].filter(
    (id) =>
      Object.prototype.hasOwnProperty.call(MODULE_SCOPES, id) &&
      (authType === 'user' || !userOnly.has(id)),
  );
}
