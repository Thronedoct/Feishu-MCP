# 部署与运行

## 安装与回退

运行环境为 Node.js 24、pnpm 10 和 Python 3.10 以上。使用锁文件安装依赖，别把本地配置放进发行目录。

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm run build
pnpm test
pnpm tools:check
node dist/index.js --stdio
```

每个版本用独立目录。AstrBot 中保留 `command=node`，将 `args` 的第一项指向已构建的 `dist/index.js`，再传 `--stdio`。版本间沿用原有 `FEISHU_APP_ID`、`FEISHU_APP_SECRET`、`FEISHU_USER_KEY`、`FEISHU_CACHE_DIR` 和 `FEISHU_FILE_ROOT`。凭证从宿主配置注入。用 `get_feishu_auth_status` 和一个已获授权的样本校验，再切换正式进程。回退时恢复原入口路径和原环境变量，再重载 MCP。切勿并行运行两个会同时刷新同一用户授权的服务。

发行压缩包包含编译产物，需安装生产依赖。独立部署可用 `npm install --ignore-scripts ./feishu-mcp-0.4.0.tgz` 后运行 `node node_modules/feishu-mcp/dist/index.js --stdio`。自行构建时统一从本仓库主分支或对应版本标签取代码。

## 身份和权限

`FEISHU_AUTH_TYPE=user` 使用已授权用户，`tenant` 使用应用。stdio 是固定身份，不能从模型输入推断群成员。HTTP 多用户部署应启用 `FEISHU_REQUIRE_USER_KEY=true` 并由可信的调用端提供稳定用户标识。不要将用户可编辑的标识当作认证凭证。

`get_feishu_auth_status` 默认返回已有授权和已启用模块声明的权限缺口。`includeIdentity=true` 仅为用户身份查询脱敏的姓名和标识尾号。权限清单用于提示，具体请求仍由飞书检查。`check_feishu_access` 不写入资源，支持 view、edit、share、comment、export、copy、print 和 manage_public。查看或导出权限不能证明下载必然成功，素材单独检查其父文档和下载设置。参考 [资源权限](https://open.feishu.cn/document/server-docs/docs/permission/permission-member/auth) 与 [刷新用户令牌](https://open.feishu.cn/document/authentication-management/access-token/refresh-user-access-token)。

| 设置 | 用途 |
| --- | --- |
| `FEISHU_ENABLED_MODULES` | 示例为 `document,sheets,bitable,transfer,calendar,auth,resources`。保留业务模块开关，智能读取不会绕过它们。 |
| `FEISHU_ACCESS_MODE` | `full` 默认保留原功能。`readwrite` 禁止删除与显式覆盖。`readonly` 仅注册只读工具，排除生成授权链接和落盘下载。 |
| `FEISHU_ALLOWED_RESOURCES` | 可选，逗号分隔的精确资源标识。可填知识库节点、空间、文件夹、表格或文档标识。未提供可校验目标的搜索等工具被拒绝。空间 ID 用于目录操作，单个知识库链接请添加其节点 ID。允许列目录不会自动允许所有子文件。 |
| `FEISHU_CONFIRM_DESTRUCTIVE` | `true` 让删除及显式覆盖先返回预览。核对目标并取得用户确认后，以相同参数附加 `confirmation`。确认值绑定当前身份和参数，5 分钟有效，单次使用，重启失效。该机制防止误操作，不能单独证明人工同意。仅常驻 MCP 支持。 |
| `FEISHU_TOOL_LOG` | `1` 向 stderr 写入诊断编号、状态、身份类型、耗时、计数和适用的错误码。宿主的工具参数及结果日志需另行控制。 |

## 智能工具与文件

- `inspect_feishu_resource` 只识别直接链接，知识库节点会向飞书解析。`read_feishu_resource` 使用 `summary`、`compact`、`raw` 或 `text`。根据资源返回结构化表格、原始块、文件文本或文件夹条目。表格样本只覆盖所选范围，默认从 A1 列至 Z 列。每次读取最多 500 行、100 列、5000 个单元格。
- `list_feishu_attachments` 用 `wikiChildren=true` 列知识库子节点。筛选后本页为空仍可能有下一页，把 `nextCursor` 传入 `pageToken`。原多维表格工具的上一页令牌字段仍为 `page_token`。
- `download_feishu_attachments` 每批至多 30 份。只有显式 `files` 列表可以传 `retryIndices`，使用上一批失败的从零开始的位置及完全相同的原列表。动态多维表来源请按记录 ID 重新取文件。`extra` 只用于素材，受保护字段优先传飞书原始下载链接。
- 文件正文按调用身份、授权、标识、权限参数、版本和 OCR 选择隔离。附件缓存至多 60 秒，文档续读至多 30 秒。`fresh=true` 或更新 `version` 可刷新附件。同一进程仅保留有限的短期文本，源文件限制 20 MiB，最多提取 200 万字符。缓存期间若飞书端修改了权限，立即重启进程可清空快照。
- 普通 DOCX、PPTX、XLSX 使用 Python 标准库。文字 PDF 和图片需要 `pypdf`、`Pillow`。旧版 Office 用 `FEISHU_LEGACY_OFFICE=true`，需安装 `olefile`、`xlrd` 和系统 `antiword`。PPT 仅解析文本记录，不运行宏，不保证还原阅读顺序。
- 扫描 PDF 需要 `pypdfium2`、Tesseract 和对应语言包。设置 `FEISHU_OCR=true`、`FEISHU_OCR_LANG=chi_sim+eng` 后，调用时显式传 `ocr=true`。默认不开启。仅本地处理，每份至多 6 页，35 秒超时。失败可拆分文件或下载原件。
- Linux 部署可安装系统依赖，也可在版本目录挂载只读 `readers`，其中 `python` 放 Python 依赖，`usr` 保留 Debian amd64 的 antiword、Tesseract、动态库和语言包目录。测试依赖用 `python -m pip install -r tests/requirements.txt`。运行 `python -B -m unittest discover -s tests -v`。

## AstrBot 群聊控制

按需将 `integrations/astrbot_plugin_feishu_access` 放入 AstrBot 的 `data/plugins`。插件默认保留原有工具，适用于 AstrBot 4.30 的原生工具调用。使用真实事件的管理员身份、平台实例、用户与群 ID，每次仅过滤当前请求的工具副本。规则顺序为管理员放行、用户、群、默认模式。

例如 `groups` 中加入 `example:groupA=readonly`，`users` 中加入 `example:memberB=none`。支持 `none`、`readonly`、`readwrite` 和 `full`。`readwrite` 对同时包含删除能力的复合工具会整体隐藏。服务名默认 `feishu-docs`。此插件不改变授权身份，对直接访问 MCP 的其他客户端无效。需要强制限制时也应配置服务端权限与资源白名单。

## 运维注意事项

错误码相同的整批下载失败会保留原始码。写入结果未知时先重新读取，核对记录 ID 和内容，禁止直接重放。预览和执行之间仍可能发生并发编辑，不能把多次 API 调用视为事务。变更工具后运行 `pnpm build` 和 `pnpm tools:docs` 更新清单。不要把实际账号、群 ID、令牌或附件内容写入测试或提交记录。
