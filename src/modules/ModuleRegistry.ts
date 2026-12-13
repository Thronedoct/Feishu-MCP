import { enabledModules } from './enabled.js';
import type { FeatureModule } from './FeatureModule.js';
import { documentModule } from './document/index.js';
import { taskModule } from './task/index.js';
import { calendarModule } from './calendar/index.js';
import { memberModule } from './member/index.js';
import { sheetsModule } from './sheets/index.js';
import { bitableModule } from './bitable/index.js';
import { transferModule } from './transfer/index.js';
import { authModule } from './auth/index.js';

import { resourcesModule } from './resources/index.js';
const ALL_MODULES: FeatureModule[] = [
  documentModule,
  taskModule,
  calendarModule,
  memberModule,
  sheetsModule,
  bitableModule,
  transferModule,
  authModule,
  resourcesModule,
];

export class ModuleRegistry {
  static readonly moduleMap = new Map<string, FeatureModule>(
    ALL_MODULES.map((m) => [m.id, m]),
  );

  /**
   * 根据配置的模块 ID 列表返回对应的模块实例
   * 会自动补全隐式依赖（如启用 task 时自动带入 member）
   * 仅 user 认证时加载 task、calendar、member；tenant 模式下自动排除
   * @param enabledIds 已启用的模块 ID，传入 ['all'] 则返回全部模块
   * @param authType 认证类型，'tenant' 时 task/calendar/member 不加载
   */
  static getEnabledModules(
    enabledIds: string[],
    authType: 'tenant' | 'user' = 'tenant',
  ): FeatureModule[] {
    const enabled = enabledModules(enabledIds, authType);
    return ALL_MODULES.filter((m) => enabled.includes(m.id));
  }

  /** 返回所有可用模块的 ID 列表 */
  static getAllModuleIds(): string[] {
    return Array.from(ModuleRegistry.moduleMap.keys());
  }

  /** 返回所有可用模块 */
  static getAllModules(): FeatureModule[] {
    return [...ALL_MODULES];
  }
}
