import { createHash } from 'node:crypto';
import { Config } from '../../utils/config.js';
import { UserContextManager } from '../../utils/auth/userContextManager.js';

export function caller() {
  const config = Config.getInstance().feishu;
  const context = UserContextManager.getInstance();
  const userKey = context.hasContext() ? context.getUserKey() : config.userKey;
  const principal = config.authType === 'tenant' ? 'tenant' : userKey;
  const identity = createHash('sha256')
    .update(
      JSON.stringify([
        config.baseUrl,
        config.appId,
        config.authType,
        principal,
      ]),
    )
    .digest('hex');
  return {
    authType: config.authType,
    identity,
    configured: Boolean(principal),
  };
}
