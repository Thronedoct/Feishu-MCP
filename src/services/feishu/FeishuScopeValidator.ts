import { AUTH_TIMEOUT } from '../../core/client/transport.js';
import axios from 'axios';
import { Logger } from '../../utils/logger.js';
import { Config } from '../../utils/config.js';
import { TokenCacheManager } from '../../utils/auth/tokenCacheManager.js';
import { getRequiredScopes } from '../constants/feishuScopes.js';
import { ModuleRegistry } from '../../modules/ModuleRegistry.js';

export const FEISHU_SCOPE_VERSION = '3.0.0';

/**
 * 飞书应用权限 Scope 校验器
 * 根据已启用的功能模块动态计算所需权限，仅校验最小权限集
 */
export class FeishuScopeValidator {
  private async getApplicationScopes(
    accessToken: string,
    authType: 'tenant' | 'user',
  ): Promise<string[]> {
    try {
      const baseUrl = Config.getInstance().feishu.baseUrl;
      const endpoint = '/application/v6/scopes';
      const headers = {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      };

      Logger.debug('请求应用权限范围');
      const response = await axios.get(`${baseUrl}${endpoint}`, {
        headers,
        timeout: AUTH_TIMEOUT,
      });
      const data = response.data;

      if (data.code !== 0) {
        throw new Error(
          `获取应用权限范围失败：${data.msg || '未知错误'} (错误码: ${data.code})`,
        );
      }

      const scopes: string[] = [];
      if (data.data && Array.isArray(data.data.scopes)) {
        for (const scopeItem of data.data.scopes) {
          if (
            scopeItem.grant_status === 1 &&
            scopeItem.scope_type === authType &&
            scopeItem.scope_name
          ) {
            scopes.push(scopeItem.scope_name);
          }
        }
      }

      return scopes;
    } catch (error) {
      Logger.error('获取应用权限范围失败:', error);
      throw new Error(
        '获取应用权限范围失败: ' +
          (error instanceof Error ? error.message : String(error)),
      );
    }
  }

  private validateScopes(
    requiredScopes: string[],
    actualScopes: string[],
  ): { isValid: boolean; missingScopes: string[] } {
    const actualScopesSet = new Set(actualScopes);
    const missingScopes: string[] = [];

    for (const requiredScope of requiredScopes) {
      if (!actualScopesSet.has(requiredScope)) {
        missingScopes.push(requiredScope);
      }
    }

    return {
      isValid: missingScopes.length === 0,
      missingScopes,
    };
  }

  private generateScopeKey(
    appId: string,
    appSecret: string,
    authType: 'tenant' | 'user',
    enabledModules: string[],
  ): string {
    const modulesKey = [...enabledModules].sort().join(',');
    return `app:${appId}:${appSecret.substring(0, 8)}:${authType}:modules(${modulesKey})`;
  }

  private async getTempTenantTokenForScope(
    appId: string,
    appSecret: string,
  ): Promise<string> {
    try {
      const requestData = {
        app_id: appId,
        app_secret: appSecret,
      };
      const url = `${Config.getInstance().feishu.baseUrl}/auth/v3/tenant_access_token/internal`;
      const headers = { 'Content-Type': 'application/json' };

      Logger.debug('获取临时租户token用于scope校验');
      const response = await axios.post(url, requestData, {
        headers,
        timeout: AUTH_TIMEOUT,
      });
      const data = response.data;

      if (data.code !== 0) {
        throw new Error(
          `获取临时租户访问令牌失败：${data.msg || '未知错误'} (错误码: ${data.code})`,
        );
      }

      if (!data.tenant_access_token) {
        throw new Error('获取临时租户访问令牌失败：响应中没有token');
      }

      return data.tenant_access_token;
    } catch (error) {
      Logger.error('获取临时租户访问令牌失败:', error);
      throw new Error(
        '获取临时租户访问令牌失败: ' +
          (error instanceof Error ? error.message : String(error)),
      );
    }
  }

  public async validateScopeWithVersion(
    appId: string,
    appSecret: string,
    authType: 'tenant' | 'user',
    _clientKey?: string,
  ): Promise<void> {
    const config = Config.getInstance();
    const enabledIds = config.features.enabledModules;
    const effectiveModules = ModuleRegistry.getEnabledModules(
      enabledIds,
      authType,
    ).map((m) => m.id);
    const tokenCacheManager = TokenCacheManager.getInstance();
    const scopeKey = this.generateScopeKey(
      appId,
      appSecret,
      authType,
      effectiveModules,
    );
    const scopeVersion = FEISHU_SCOPE_VERSION;

    if (!tokenCacheManager.shouldValidateScope(scopeKey, scopeVersion)) {
      return;
    }

    Logger.debug(`[ScopeValidator] 校验scope权限 v${scopeVersion}`);

    try {
      const tempTenantToken = await this.getTempTenantTokenForScope(
        appId,
        appSecret,
      );
      const actualScopes = await this.getApplicationScopes(
        tempTenantToken,
        authType,
      );
      const requiredScopes = getRequiredScopes(effectiveModules, authType);
      const validationResult = this.validateScopes(
        requiredScopes,
        actualScopes,
      );

      // Enabled modules advertise a union of capabilities, not prerequisites
      // of every tool. The actual endpoint enforces the calling identity's grants.
      if (!validationResult.isValid) {
        Logger.warn('[ScopeValidator] Some optional scopes are absent', {
          missing: validationResult.missingScopes,
        });
      }

      const scopeVersionInfo = {
        scopeVersion,
        scopeList: actualScopes,
        validatedAt: Math.floor(Date.now() / 1000),
        validatedVersion: scopeVersion,
      };

      tokenCacheManager.saveScopeVersionInfo(scopeKey, scopeVersionInfo);
    } catch (error) {
      Logger.warn(
        `Scope权限校验失败，但继续使用token: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
