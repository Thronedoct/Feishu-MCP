# 飞书工具清单

由 `npm run tools:docs` 根据注册表生成。表格中的权限表示模块申请的范围，实际调用还需满足资源权限。

## 飞书文档 · document (16)

支持应用和用户身份。

`docx:document.block:convert`、`base:app:read`、`bitable:app`、`bitable:app:readonly`、`board:whiteboard:node:create`、`board:whiteboard:node:read`、`contact:user.employee_id:readonly`、`docs:document.content:read`、`docx:document`、`docx:document:create`、`docx:document:readonly`、`drive:drive`、`drive:drive:readonly`、`drive:file`、`drive:file:upload`、`sheets:spreadsheet`、`sheets:spreadsheet:readonly`、`space:document:retrieve`、`space:folder:create`、`wiki:space:read`、`wiki:space:retrieve`、`wiki:wiki`、`wiki:wiki:readonly`、`search:docs:read`、`offline_access`

### create_feishu_document

Creates a new Feishu document and returns its information. Supports two modes: (1) Feishu Drive folder mode: use folderToken to create a document in a folder. (2) Wiki space node mode: use wikiContext with spaceId (and optional parentNodeToken) to create a node (document) in a wiki space. IMPORTANT: In wiki spaces, documents are nodes themselves - they can act as parent nodes containing child documents, and can also be edited as regular documents. The created node returns both node_token (node ID, can be used as parentNodeToken for creating child nodes) and obj_token (document ID, can be used for document editing operations like get_feishu_document_blocks, batch_create_feishu_blocks, etc.). Only one mode can be used at a time - provide either folderToken OR wikiContext, not both.

可写。参数（* 表示必填）

`title*`、`folderToken`、`wikiContext`

### import_markdown_to_feishu_document

Imports Markdown into a Feishu docx document. Use wikiContext to target a Wiki space and optional parent node. folderToken and wikiContext are mutually exclusive. If neither is provided, the document is imported to the personal Drive root.

可写。参数（* 表示必填）

`markdown*`、`title`、`folderToken`、`wikiContext`、`fileName`

### get_feishu_document_info

Identify a Docx, Wiki, Sheets or Base link. Wiki resolves obj_type and obj_token. Direct table URLs are parsed locally, not permission-checked.

只读。参数（* 表示必填）

`documentId*`、`documentType`

### get_feishu_document_blocks

Read Docx or Wiki. Use text for bounded reading, attachments for file.token and file.name, raw for editing blocks.

只读。参数（* 表示必填）

`documentId*`、`mode`、`offset`、`limit`

### search_feishu_documents

Searches for documents and/or Wiki knowledge base nodes in Feishu. Supports keyword-based search with type filtering (document, wiki, or both). Returns document and wiki information including title, type, and owner. Supports pagination: use offset for document search pagination and pageToken for wiki search pagination. Each type (document or wiki) can return up to 100 results maximum per search. Default page size is 20 items.

只读。参数（* 表示必填）

`searchKey*`、`searchType`、`offset`、`pageToken`

### batch_update_feishu_block_text

Updates text content and styling of multiple document blocks. For Feishu wiki links (https://xxx.feishu.cn/wiki/xxx), use get_feishu_document_info first to obtain the documentId, then use that ID for editing operations.

可写。参数（* 表示必填）

`documentId*`、`updates*`

### batch_create_feishu_blocks

Creates one or more blocks at a specified position within a Feishu document. Supports text, code, heading, list, image, mermaid, and whiteboard block types. Accepts any number of blocks. For Feishu wiki links (https://xxx.feishu.cn/wiki/xxx), use get_feishu_document_info first to obtain the documentId, then use that ID for editing operations.

可写。参数（* 表示必填）

`documentId*`、`parentBlockId*`、`index*`、`blocks*`

### delete_feishu_document_blocks

Deletes a consecutive range of blocks from a Feishu document identified by startIndex (inclusive) and endIndex (exclusive). For Feishu wiki links (https://xxx.feishu.cn/wiki/xxx), use get_feishu_document_info first to obtain the documentId, then use that ID for editing operations.

可写。参数（* 表示必填）

`documentId*`、`parentBlockId*`、`startIndex*`、`endIndex*`

### get_feishu_image_resource

Preview an image using block.image.token from get_feishu_document_blocks (block_type=27). For file attachments or saving to disk use download_feishu_attachments (transfer module).

只读。参数（* 表示必填）

`mediaId*`、`extra`、`thumbnail`

### upload_and_bind_image_to_block

Uploads images from local paths or URLs and binds them to existing empty image blocks. This tool is used after creating image blocks with batch_create_feishu_blocks tool. It handles uploading the image media and setting the image content to the specified block IDs. Supports local file paths and HTTP/HTTPS URLs. Each image upload and binding is processed independently, and all results are returned in order.

可写。参数（* 表示必填）

`documentId*`、`images*`

### create_feishu_table

Creates a table block with specified rows and columns in a Feishu document. Each cell can contain text, list, code, or other block types. For Feishu wiki links (https://xxx.feishu.cn/wiki/xxx), use get_feishu_document_info first to obtain the documentId, then use that ID for editing operations.

可写。参数（* 表示必填）

`documentId*`、`parentBlockId*`、`index*`、`tableConfig*`

### get_feishu_whiteboard_content

Retrieves the content and structure of a Feishu whiteboard. Use this to analyze whiteboard content, extract information, or understand the structure of collaborative diagrams. The whiteboard ID can be obtained from the board.token field when getting document blocks with block_type: 43.

只读。参数（* 表示必填）

`whiteboardId*`

### fill_whiteboard_with_plantuml

Fills whiteboard blocks with PlantUML or Mermaid diagram code. Accepts any number of whiteboards. Returns per-item success/failure details.

可写。参数（* 表示必填）

`whiteboards*`

### get_feishu_root_folder_info

Retrieves the root folder in Feishu Drive, wiki spaces list, and "My Library". Use this when you need to browse folders or wiki spaces from the root. If you know the wiki node name, you can also use search_feishu_documents to directly locate specific wiki nodes instead of traversing from root. Returns root folder token, all wiki spaces, and personal library information.

只读。参数（* 表示必填）

无参数

### get_feishu_folder_files

Retrieves a list of files and subfolders in a specified folder or wiki space node. Supports two modes: (1) Feishu Drive folder mode: use folderToken to get files in a Feishu Drive folder. (2) Wiki space node mode: use wikiContext with spaceId (and optional parentNodeToken) to get documents under a wiki space node. If parentNodeToken is not provided, retrieves nodes from the root of the wiki space. Provide either folderToken or wikiContext. For obj_type=file, pass obj_token as fileToken with resourceType=file to download_feishu_attachments or read_feishu_attachment.

只读。参数（* 表示必填）

`folderToken`、`wikiContext`、`pageToken`、`pageSize`

### create_feishu_folder

Creates a new folder in a specified parent folder. Use this to organize documents and files within your Feishu Drive structure. Returns the token and URL of the newly created folder.

可写。参数（* 表示必填）

`folderToken*`、`folderName*`


## 飞书任务 · task (4)

仅支持用户身份。

`task:task:write`

### list_feishu_tasks

Lists tasks assigned to the current user ("我负责的"). Returns up to 100 items per call (2 pages of 50). Optional pageToken for next page, optional completed (true=done only, false=todo only). Response includes slimmed task fields: guid, summary, description, due, reminders, creator, members, status, task_id, url, etc. Requires user_access_token.

只读。参数（* 表示必填）

`pageToken`、`completed`

### create_feishu_task

Batch creates Feishu tasks or nested subtasks. Pass an array of task items; each item has summary (required), optional description/due/members/repeat_rule/start/mode/is_milestone, optional parentTaskGuid (create under existing task), and optional subTasks (nested subtasks, multi-level). Use open_id from get_feishu_users for assignees. Min 1, max 50 top-level items; max 50 subTasks per level. Returns nested results and path-indexed errors.

可写。参数（* 表示必填）

`tasks*`

### update_feishu_task

Updates an existing Feishu task. Provide task_guid and the fields to change. Supports summary, description, due, completed_at (use "0" to restore to unfinished), repeat_rule, start, mode, is_milestone. Also supports addAssigneeIds/addFollowerIds and removeAssigneeIds/removeFollowerIds for members; addReminderRelativeMinutes to add a reminder (task must have due; only one per task—remove first if needed) and removeReminderIds (from task.reminders[].id) to remove reminders. At least one update is required.

可写。参数（* 表示必填）

`taskGuid*`、`summary`、`description`、`dueTimestamp`、`isDueAllDay`、`completedAt`、`repeatRule`、`startTimestamp`、`isStartAllDay`、`mode`、`isMilestone`、`addAssigneeIds`、`addFollowerIds`、`removeAssigneeIds`、`removeFollowerIds`、`addReminderRelativeMinutes`、`removeReminderIds`

### delete_feishu_task

Deletes one or more Feishu tasks by task_guid. Pass an array of task GUIDs (min 1, max 50). Requires edit permission on each task. Returns deleted guids and per-item errors. Deleted tasks cannot be retrieved.

可写。参数（* 表示必填）

`taskGuids*`


## 飞书日历 · calendar (9)

仅支持用户身份。

`calendar:calendar`、`calendar:calendar:readonly`、`offline_access`

### get_feishu_primary_calendar

Get the current user primary calendar and user open_id.

只读。参数（* 表示必填）

无参数

### list_feishu_calendars

List subscribed calendars and access roles; follow page_token.

只读。参数（* 表示必填）

`pageSize`、`pageToken`

### list_feishu_calendar_events

List event definitions, including recurring series. Use instances for expanded occurrences. Follow page_token; sync_token cannot be combined with time restrictions.

只读。参数（* 表示必填）

`calendarId*`、`options`

### get_feishu_calendar_event

Read an event before editing it.

只读。参数（* 表示必填）

`calendarId*`、`eventId*`

### get_feishu_calendar_instances

Expand recurring events within a time window of at most 40 days. Unix seconds, end exclusive.

只读。参数（* 表示必填）

`calendarId*`、`startTime*`、`endTime*`

### create_feishu_calendar_event

Create an event without inviting attendees. Use a stable UUID idempotencyKey for retries. All-day end date is exclusive. Only create requested events.

可写。参数（* 表示必填）

`calendarId*`、`idempotencyKey*`、`event*`

### update_feishu_calendar_event

Patch selected event fields. Read the event first. Notifications use need_notification. Only edit requested events.

可写。参数（* 表示必填）

`calendarId*`、`eventId*`、`event*`

### delete_feishu_calendar_event

Delete/cancel the selected event, only on explicit request. May notify participants.

可写。参数（* 表示必填）

`calendarId*`、`eventId*`、`notify`

### get_feishu_calendar_free_busy

Query primary-calendar availability by user open_id over an RFC3339 interval.

只读。参数（* 表示必填）

`userId*`、`timeMin*`、`timeMax*`


## 飞书成员 · member (1)

仅支持用户身份。

`contact:contact.base:readonly`、`contact:user.base:readonly`、`contact:user:search`、`contact:user.employee_id:readonly`

### get_feishu_users

Get Feishu users by either (1) name search or (2) user IDs. Provide exactly one: queries [{ query, pageToken? }, ...] (1–20 items; pageToken per query for pagination), OR userIdsParam [{ id, idType }, ...] (1–50 items) to batch get by ID. Returns user list with basic info: open_id, user_id, name, department_ids, email, mobile, status, avatar, etc.

只读。参数（* 表示必填）

`queries`、`userIdsParam`


## 飞书电子表格 · sheets (13)

支持应用和用户身份。

`sheets:spreadsheet`、`wiki:wiki:readonly`、`offline_access`

### update_feishu_sheet

Rename, reorder, hide, or freeze a worksheet. Counts of zero unfreeze. Inspect the sheet before changing layout.

可写。参数（* 表示必填）

`spreadsheet*`、`sheetId`、`properties*`

### edit_feishu_sheet_dimensions

Insert/delete rows or columns, or resize them in pixels. Indices are zero-based, endIndex exclusive. Read affected data/formulas before structural edits; deletion needs an explicit request.

可写。参数（* 表示必填）

`spreadsheet*`、`dimension*`、`operation*`

### merge_feishu_sheet_cells

Merge/unmerge a bounded range. Read cells first: merging discards non-anchor values. Only merge with explicit user intent.

可写。参数（* 表示必填）

`spreadsheet*`、`range*`、`mergeType`

### style_feishu_sheet_cells

Apply styles to explicit ranges. Alignment: hAlign=0 left/1 center/2 right, vAlign=0 top/1 middle/2 bottom. Font size is a number from 9 to 36.

可写。参数（* 表示必填）

`spreadsheet*`、`ranges*`、`style*`

### get_feishu_sheet_filter

Inspect a worksheet filter and its conditions.

只读。参数（* 表示必填）

`spreadsheet*`、`sheetId`

### set_feishu_sheet_filter

Create, update, or remove a worksheet filter. col uses a column letter. Follow Feishu filter_type/compare_type values.

可写。参数（* 表示必填）

`spreadsheet*`、`sheetId`、`operation*`

### upsert_feishu_sheet_rows

Match rows by a unique header within a bounded range whose first row is the header. Preview by default, then repeat with apply=true and previewToken. Appends use empty rows inside that range. Other columns remain untouched. No transaction: coordinate concurrent edits.

可写。参数（* 表示必填）

`spreadsheet*`、`range*`、`keyField*`、`records*`、`apply`、`previewToken`

### create_feishu_spreadsheet

Create an independent Feishu spreadsheet, optionally in a Drive folder.

可写。参数（* 表示必填）

`title*`、`folderToken`

### list_feishu_sheets

List worksheets and their sheet_id, title, and dimensions. Use sheet_id in A1 ranges.

只读。参数（* 表示必填）

`spreadsheet*`

### read_feishu_sheet_cells

Read a bounded A1 range. Select Formula to inspect formulas or UnformattedValue for raw values. Split large reads into ranges.

只读。参数（* 表示必填）

`spreadsheet*`、`range*`、`valueRenderOption`、`dateTimeRenderOption`

### write_feishu_sheet_cells

Write one or more explicit A1 ranges. Existing cells in those ranges are overwritten. Read the target range before editing. Values are row arrays; formula cells use {"type":"formula","text":"=SUM(A1:A3)"}.

可写。参数（* 表示必填）

`spreadsheet*`、`valueRanges*`

### append_feishu_sheet_rows

Append rows after the existing data in the specified worksheet range. This creates new rows of data; repeat only if the previous request is known to have failed.

可写。参数（* 表示必填）

`spreadsheet*`、`valueRange*`

### add_feishu_sheet

Add a worksheet to an existing spreadsheet and return its sheet_id.

可写。参数（* 表示必填）

`spreadsheet*`、`title*`


## 飞书多维表格 · bitable (17)

支持应用和用户身份。

`bitable:app`、`wiki:wiki:readonly`、`offline_access`

### create_feishu_bitable_field

Add a field. Types include text=1, number=2, single-select=3, multi-select=4, date=5. Select options go in property.options.

可写。参数（* 表示必填）

`base*`、`tableId`、`field*`

### update_feishu_bitable_field

Replace field definition. Read the current definition first and preserve select option IDs. Type changes can transform existing data.

可写。参数（* 表示必填）

`base*`、`tableId`、`fieldId*`、`field*`

### delete_feishu_bitable_field

Delete the specified field and its cell data, only on explicit request.

可写。参数（* 表示必填）

`base*`、`tableId`、`fieldId*`

### list_feishu_bitable_views

List views; follow page_token while has_more is true.

只读。参数（* 表示必填）

`base*`、`tableId`、`pageSize`、`pageToken`

### get_feishu_bitable_view

Read a view including filters and hidden fields before editing.

只读。参数（* 表示必填）

`base*`、`tableId`、`viewId`

### create_feishu_bitable_view

Create a grid, kanban, gallery, gantt, or form view.

可写。参数（* 表示必填）

`base*`、`tableId`、`name*`、`type`

### update_feishu_bitable_view

Update view name, filters, hidden fields, or hierarchy. View filters use field IDs and JSON-encoded string values, unlike record search filters.

可写。参数（* 表示必填）

`base*`、`tableId`、`viewId`、`view*`

### delete_feishu_bitable_view

Delete the selected view, only on explicit request. Records are retained.

可写。参数（* 表示必填）

`base*`、`tableId`、`viewId`

### upsert_feishu_bitable_records

Match nonempty text/number keys; preview creates and changed fields by default. After review, repeat the same input with apply=true and the returned previewToken. Duplicate keys or changed target data stop the write. This is not a transaction; concurrent edits require coordination.

可写。参数（* 表示必填）

`base*`、`tableId`、`keyField*`、`records*`、`apply`、`previewToken`

### create_feishu_bitable

Create a new Feishu Base, optionally in a Drive folder.

可写。参数（* 表示必填）

`name*`、`folderToken`

### list_feishu_bitable_tables

List data tables in a Base. Follow page_token while has_more is true.

只读。参数（* 表示必填）

`base*`、`pageSize`、`pageToken`

### create_feishu_bitable_table

Create a data table in a Base, optionally defining its fields. The first field is the primary field and must use a supported primary-field type.

可写。参数（* 表示必填）

`base*`、`name*`、`fields`

### list_feishu_bitable_fields

Inspect field names, types, options, and properties before reading or writing records. Formula and lookup fields are computed. Follow page_token while has_more is true.

只读。参数（* 表示必填）

`base*`、`tableId`、`pageSize`、`pageToken`、`fresh`

### search_feishu_bitable_records

Use the original /wiki/ or /base/ link including ?table=...&view=... as base. Select fieldNames and mode. For files pass the same link to download_feishu_attachments.

只读。参数（* 表示必填）

`base*`、`tableId`、`mode`、`maxPages`、`viewId`、`fieldNames`、`filter`、`sort`、`automaticFields`、`pageSize`、`pageToken`

### create_feishu_bitable_records

Create up to 500 records in one request. Field keys are field names. Read the field schema first. Repeating a successful request creates additional records.

可写。参数（* 表示必填）

`base*`、`tableId`、`records*`

### update_feishu_bitable_records

Update up to 500 records by record_id. Only supplied fields are updated. Query records and inspect field types first.

可写。参数（* 表示必填）

`base*`、`tableId`、`records*`

### delete_feishu_bitable_records

Delete the explicitly selected records from a data table. Requires an explicit user request to delete these records. Query and verify their record_id values first.

可写。参数（* 表示必填）

`base*`、`tableId`、`recordIds*`


## 文件传输 · transfer (6)

支持应用和用户身份。

`drive:export:readonly`、`drive:drive`、`sheets:spreadsheet`、`bitable:app`、`wiki:wiki:readonly`、`offline_access`

### download_feishu_attachments

Download up to 30 original attachments for host file tools, vision or analysis. Use each returned localPath. For Wiki files pass resourceType=file and obj_token. Pass files OR source with the original Base URL and attachment field. Online docs need export.

可写。参数（* 表示必填）

`files`、`source`、`retryIndices`、`onConflict`

### read_feishu_attachment

Quick text preview only (20 MiB). Use resourceType=file for Wiki file obj_token. Continue with nextOffset. For scans, layout, exact spreadsheet data or editing, download the original and use host tools. Optional local OCR is a fallback.

只读。参数（* 表示必填）

`fileToken*`、`resourceType`、`extra`、`version`、`fresh`、`ocr`、`offset`、`limit`

### import_feishu_table_file

Import a CSV/XLSX/XLS from the current file root as a NEW spreadsheet or Base. Uses native conversion. Returns an asynchronous ticket; query status until job_status=0. Do not repeat an import while it is running.

可写。参数（* 表示必填）

`localPath*`、`type*`、`folderToken`、`title`

### export_feishu_table_file

Start a native CSV/XLSX export. subId is the worksheet ID for CSV or the data table ID for Base. Query status, then download using the returned ticket and token.

可写。参数（* 表示必填）

`table*`、`type*`、`format*`、`subId`

### get_feishu_table_transfer_status

Read an import/export job. job_status=0 means success, 1/2 waiting/running, others failure. Imports return the new token and URL. Exports require the source token.

只读。参数（* 表示必填）

`direction*`、`ticket*`、`token`

### download_feishu_table_export

Save a completed export for host tools and return localPath. fileName has no directories and must match the export extension. Preserve existing files unless overwrite=true is explicitly requested.

可写。参数（* 表示必填）

`ticket*`、`token*`、`fileName*`、`overwrite`


## 授权状态 · auth (2)

支持应用和用户身份。

`offline_access`

### get_feishu_auth_status

Inspect authorization status and missing scopes for the current user, without revealing access tokens, refresh tokens, or secrets.

只读。参数（* 表示必填）

`includeIdentity`

### get_feishu_authorization_url

Generate a 15-minute authorization link for the current user and enabled modules. Opening this link requires user interaction. The configured callback server must be reachable.

只读。参数（* 表示必填）

无参数


## 飞书资源 · resources (5)

支持应用和用户身份。

`wiki:wiki:readonly`、`offline_access`

### inspect_feishu_resource

Identify a Feishu link, resolve Wiki nodes and preserve table, view and sheet choices. No proof of download permission.

只读。参数（* 表示必填）

`resource*`、`resourceType`

### inspect_feishu_table

Inspect sheets, dimensions, Base fields and a small sample. Select a table or sheet if prompted.

只读。参数（* 表示必填）

`resource*`、`resourceType`、`sheetId`、`tableId`、`viewId`、`range`、`fieldNames`、`pageSize`、`pageToken`

### list_feishu_attachments

List embedded media, Base attachments or Drive files. For standalone children of a Wiki node, set wikiChildren=true. Continue with nextCursor even on empty filtered pages.

只读。参数（* 表示必填）

`resource*`、`resourceType`、`sheetId`、`tableId`、`viewId`、`range`、`fieldNames`、`pageSize`、`pageToken`、`wikiChildren`

### check_feishu_access

Check the active identity and a specific resource permission without writing. View or export does not prove download permission.

只读。参数（* 表示必填）

`resource*`、`resourceType`、`action`

### read_feishu_resource

Read a Feishu URL. Sheets use bounded ranges, Base and folders use pageToken, file and docx text use offset. Follow nextCursor or nextOffset. File previews are text only. For visuals or editing use download_feishu_attachments and host tools.

只读。参数（* 表示必填）

`resource*`、`resourceType`、`sheetId`、`tableId`、`viewId`、`range`、`fieldNames`、`pageSize`、`pageToken`、`mode`、`ocr`、`fresh`、`version`、`offset`、`limit`
