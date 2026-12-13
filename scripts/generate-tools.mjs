import {readFileSync,writeFileSync} from 'node:fs';
import {ModuleRegistry} from '../dist/modules/ModuleRegistry.js';
import {FeishuApiService} from '../dist/services/feishuApiService.js';
import {toJsonSchemaCompat} from '@modelcontextprotocol/sdk/server/zod-json-schema-compat.js';

const api=FeishuApiService.getInstance();
const modules=ModuleRegistry.getAllModules();
const tenant=new Set(ModuleRegistry.getEnabledModules(['all'],'tenant'));
const lines=['# 飞书工具清单','','由 `npm run tools:docs` 根据注册表生成。表格中的权限表示模块申请的范围，实际调用还需满足资源权限。'];
let count=0;
for(const mod of modules) {
 const tools=mod.tools(api);
 count+=tools.length;
 lines.push('',`## ${mod.name} · ${mod.id} (${tools.length})`,'',tenant.has(mod)?'支持应用和用户身份。':'仅支持用户身份。','',
  [...new Set([...mod.requiredScopes.tenant,...mod.requiredScopes.userOnly])].map(s=>'`'+s+'`').join('、'),'');
 for(const tool of tools) {
  const schema=toJsonSchemaCompat(tool.schema);
  const fields=Object.keys(schema.properties??{}).map(name=>name+((schema.required??[]).includes(name)?'*':''));
  lines.push(`### ${tool.name}`,'',tool.description,'',`${tool.readOnly?'只读':'可写'}。参数（* 表示必填）`,'',fields.length?'`'+fields.join('`、`')+'`':'无参数','');
 }
}
const file=new URL('../docs/tools.md',import.meta.url);
const content=lines.join('\n');
if(process.argv.includes('--check')) {
 if(readFileSync(file,'utf8').replaceAll('\r\n','\n')!==content)throw new Error('Run npm run tools:docs');
} else writeFileSync(file,content);
console.log('Tools:',count);
