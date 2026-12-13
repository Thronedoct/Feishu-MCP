import { Request, Response } from 'express';
import { AuthService } from './feishuAuthService.js';
import { Config } from '../utils/config.js';
import { renderFeishuAuthResultHtml } from '../utils/document.js';
import { AuthUtils, TokenCacheManager } from '../utils/auth/index.js';
import { Logger } from '../utils/logger.js';

function sendResult(res: Response, error?: string) {
  const html = renderFeishuAuthResultHtml({ error });
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
  );
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.status(200).send(html);
}
const authService = new AuthService();
const config = Config.getInstance();

export async function callback(req: Request, res: Response) {
  const code = req.query.code as string;
  const state = req.query.state as string;
  Logger.debug(
    `[callback] query: code=${code ? '***' : 'missing'}, state=${state ? 'present' : 'missing'}`,
  );

  if (!code) {
    Logger.warn('[callback] 缺少code参数');
    return sendResult(res, '缺少code参数');
  }

  if (!state) {
    Logger.warn('[callback] 缺少state参数');
    return sendResult(res, '缺少state参数');
  }

  // 解析state参数
  const stateData = AuthUtils.decodeState(state);
  if (!stateData) {
    Logger.warn('[callback] state参数解析失败');
    return sendResult(res, 'state参数格式错误');
  }

  const { appId, appSecret, clientKey, redirectUri, userKeyHint } = stateData;
  Logger.debug(
    `[callback] 解析state成功: clientKey=${clientKey ? '***' : 'missing'}`,
  );

  // 验证state中的appId和appSecret是否与配置匹配
  const configAppId = config.feishu.appId;
  const configAppSecret = config.feishu.appSecret;
  if (appId !== configAppId || appSecret !== configAppSecret) {
    Logger.warn('[callback] state中的appId或appSecret与配置不匹配');
    return sendResult(res, 'state参数验证失败');
  }

  // 使用从state中解析的redirect_uri，如果没有则使用默认值
  const redirect_uri =
    redirectUri || `http://localhost:${config.server.port}/callback`;
  const session = (req as any).session;
  const code_verifier = session?.code_verifier || undefined;

  try {
    // 获取 user_access_token
    const tokenResp = await authService.getUserTokenByCode({
      client_id: appId,
      client_secret: appSecret,
      code,
      redirect_uri,
      code_verifier,
    });
    const data =
      tokenResp && typeof tokenResp === 'object' ? tokenResp : undefined;
    Logger.debug('[callback] feishu token response:', {
      code: data?.code,
      has_access_token: !!data?.access_token,
      expires_in: data?.expires_in,
    });

    if (!data?.access_token || !data.expires_in) {
      return sendResult(
        res,
        `授权失败，飞书错误码 ${Number(data?.code) || 'unknown'}`,
      );
    }

    // 使用TokenCacheManager缓存token信息
    const tokenCacheManager = TokenCacheManager.getInstance();
    // 计算过期时间戳
    data.expires_at = Math.floor(Date.now() / 1000) + data.expires_in;
    if (data.refresh_token_expires_in) {
      data.refresh_token_expires_at =
        Math.floor(Date.now() / 1000) + data.refresh_token_expires_in;
    }

    // 添加client_id和client_secret，用于后续刷新token
    data.client_id = appId;
    data.client_secret = appSecret;

    // 缓存token信息
    const refreshTtl = data.refresh_token_expires_in || data.expires_in;
    if (
      tokenCacheManager.cacheUserToken(
        clientKey,
        data,
        refreshTtl,
        userKeyHint,
      ) === false
    )
      return sendResult(res, '授权未能保存。请检查缓存目录权限后重试。');
    Logger.infoOnce(`[callback] 用户授权成功，token已缓存`);

    return sendResult(res);
  } catch {
    Logger.error('[callback] OAuth exchange failed');
    return sendResult(res, '获取授权失败，请重新发起授权。');
  }
}
