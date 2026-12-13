"""Per-request tool selection based only on trusted AstrBot event metadata."""

from copy import copy

READ_PREFIXES = ("get_", "list_", "search_", "inspect_", "read_", "check_")
MODES = {"none", "readonly", "readwrite", "full"}


def select_mode(config, event):
    if event.is_admin() and config.get("admin_full", True):
        return "full"
    platform = event.get_platform_id()
    identities = [("users", event.get_sender_id()), ("groups", event.get_group_id())]
    for category, subject in identities:
        if not subject:
            continue
        key = f"{platform}:{subject}"
        for rule in config.get(category, []):
            target, _, mode = rule.rpartition("=")
            if target.strip() == key:
                return mode.strip() if mode.strip() in MODES else "none"
    return config.get("default_mode", "full")


def allowed(name, mode):
    if mode == "full":
        return True
    if mode == "readonly":
        return name.startswith(READ_PREFIXES) and name != "get_feishu_authorization_url"
    if mode == "readwrite":
        return not name.startswith("delete_") and name not in {
            "get_feishu_authorization_url", "download_feishu_table_export",
            "edit_feishu_sheet_dimensions", "set_feishu_sheet_filter",
        }
    return False


def filter_tools(tool_set, server, mode):
    if mode == "full":
        return tool_set

    def include(tool):
        if getattr(tool, "mcp_server_name", None) != server:
            return True
        source = getattr(tool, "mcp_tool", None)
        return allowed(getattr(source, "name", ""), mode)

    subset = copy(tool_set)
    subset.tools = [tool for tool in tool_set.tools if include(tool)]
    return subset
