from pathlib import Path

from astrbot.api import AstrBotConfig
from astrbot.api.event import AstrMessageEvent, filter
from astrbot.api.provider import ProviderRequest
from astrbot.api.star import Context, Star
from astrbot.core.utils.astrbot_path import get_astrbot_data_path

from .access import filter_tools, select_mode


class FeishuAccess(Star):
    def __init__(self, context: Context, config: AstrBotConfig):
        super().__init__(context)
        self.config = config

    @filter.on_llm_request(priority=-1000)
    async def select_feishu_tools(self, event: AstrMessageEvent, req: ProviderRequest):
        if req.func_tool is None:
            return
        server = self.config.get("server", "feishu-docs")
        tools = filter_tools(req.func_tool, server, select_mode(self.config, event))
        req.func_tool = tools
        if not any(
            getattr(t, "mcp_server_name", None) == server
            and "workspaceTransfer" in t.parameters.get("properties", {})
            for t in tools.tools
        ):
            return
        from .workspace import bind_workspace

        root = Path(get_astrbot_data_path()) / self.config.get(
            "transfer_root", "feishu-files"
        )
        req.func_tool = bind_workspace(
            tools, server, root.resolve(), show_pages=self.config.get("pdf_pages", True)
        )
