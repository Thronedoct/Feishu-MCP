from astrbot.api import AstrBotConfig
from astrbot.api.event import AstrMessageEvent, filter
from astrbot.api.provider import ProviderRequest
from astrbot.api.star import Context, Star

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
        req.func_tool = filter_tools(req.func_tool, server, select_mode(self.config, event))
